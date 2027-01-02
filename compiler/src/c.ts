// C for the lowering wasm.ts, wgsl.ts and js-scalar.ts print (scalar.ts),
// printed as C: native programs (docs/design/targets/NATIVE.md). Float64 is
// `double`, Bool is an `int32_t` 0 or 1, a record is a struct passed by
// value, a let is a local, and `if` and a match are statements. Lower with
// `{ records: true }` to have records, `{ data: true }` for data too.
//
// The numbers are the evaluator's, bit for bit, on any C compiler that
// keeps IEEE 754's rules: + − × ÷, sqrt and floor are exact in C as in
// JavaScript, and `mod` is fmod twice (as runtime.js's `$mod`). sin, cos,
// tan, exp, log, pow and atan2 are the platform's own, libm's, within a few
// ulp of the evaluator's (SPEC §3.2, Ersagun 2026-11-03, C144); with
// `math: "fdlibm"` they are V8's fdlibm translated to C (c-math.ts), what
// Node's Math runs, the same bits, which the agreement tests build with.
// What a compiler may do to the rest, it must
// be told not to: contract a·b + c into one fused step (GCC does on
// aarch64 unless -ffp-contract=off), or keep x87's extra bits on 32-bit
// x86 (-msse2 -mfpmath=sse). CFLAGS has the flags.
//
// Data (N2) is a pointer to a cell: a count, the cell's type and case,
// then the fields, one C struct per case. A case with no fields is one
// static cell whose count is 0, which means it is never counted or freed.
import { TICKET_V } from "../../ters/src/lang/std.ts";
import { copiedArrays, writtenArrays } from "./written-arrays.ts";
import { roundTrips } from "./round-trips.ts";
import { envSet } from "./zero-parts.ts";
import { comparedPieces } from "./text-pieces.ts";
import { originalOf, PRELUDE_DEFS, TREE_SIZES, typedOriginalOf } from "../../ters/src/lang/prelude-ids.ts";
// Values are owned: whoever holds one gives it on (to a call, a field, a
// let) or drops it, so a function owns its inputs. Each use of a local is
// the last one or a `dup`, and a local that one branch doesn't use is
// dropped where that branch starts: the liveness half of Koka's Perceus
// (Reinking, Xie, de Moura and Leijen, PLDI 2021); reuse comes in N5.
// Reading a field borrows the cell and dups the field. A cell whose count
// reaches 0 frees its fields' counts in turn, from a stack of cells rather
// than by recursion, so a million-long list frees in constant C stack.
//
// Functions as values (N3) are cells too: the code's address, then what
// the function captured. A search's box (a record the lowering makes with
// a field the search sets) is a cell, since the search and its caller
// share it. A function with one answer or none sets `lab_st` (1: none)
// and returns a zero, as WebAssembly's give a status (W4a): a call of one
// checks it and goes to the nearest attempt (first, optional, a budget)
// with `goto`, dropping on the way what that attempt won't use. Searches
// with several answers are already functions taking the rest of the
// search (W4d), so they need nothing more. lab_st is 0 except while one
// of these is on its way out.
//
// A call to itself as the last step is a loop, as in WGSL; other recursion
// recurses. A budget (with fuel) is one variable, `lab_fuel`, spent as in
// the other targets.
//
// Ints and Texts (N4a) are c-rt.ts's: an Int a word that is the value or a
// counted cell of limbs, a Text a counted cell of UTF-8. Abort is status 2,
// its reason in `lab_reason`, and a handler a label for it as an attempt
// is for status 1. Every call is a statement of its own, in order, since C
// runs a call's arguments in any order and a call may drop what another
// argument reads. The console and files (N4b) are c-rt.ts's too, and
// `main` (opts.main) runs the program on a thread with a big stack. What
// can't be printed is in `refused`, with the reason, and so is anything
// that calls it.

import { FDLIBM_C } from "./c-math.ts";
import { itemReads } from "./item-reads.ts";
import { LAYOUT_C, UI_HEADLESS_C } from "./c-layout.ts";
import { BASE, C_TAKEN, cName, FIBERS_FIRST, POSIX, reservedNames, RT_C, runtimeC, WORLD_H, type ListNames } from "./c-rt.ts";
// The `lab_` names c.ts's own runtime text defines (the thread pool, the
// shared counts, stops, fdlibm's maths), kept from a program's definitions
// (I214). c-rt.ts's are found in its text (reservedNames).
export const C_RUNTIME = ["next", "again", "grid_entry", "bytes", "mesh", "draw", "sp_in", "sp_one", "sp_eight", "sp_one_m", "sp_m", "sp_go", "sp_done", "sp_fn", "sp_arg", "sp_gen", "sp_busy", "sp_n", "sp_loop", "sp_share", "sp_job", "sp_rows", "spd_one", "spd_eight", "grid_order", "g_x", "g_near", "g_c", "g_by", "g_lo", "g_hi", "g_st", "g_start", "g_job", "_hd", "_hd_cap", "_hd_n", "_held", "_hold", "_holds", "_hs", "_hs_cap", "_hs_n", "_hseen", "_int_hold", "mk", "mk_n", "mk_cap", "unshare", "fz", "fz_cap", "freeze", "thaw", "_dup_shared", "_last_shared", "argc", "argv", "bail", "bits", "block", "block_end", "closure", "code", "dclosure", "crd", "cwr", "dc_c", "dc_depth", "dc_done", "dc_failed", "dc_finish", "dc_go", "dc_join", "dc_m", "dc_on", "dc_push", "dc_serve", "dc_stack", "dc_take", "dc_task", "dead", "dead_cap", "dead_n", "fdlibm_atan2", "fdlibm_cos", "fdlibm_exp", "fdlibm_log", "fdlibm_pow", "fdlibm_sin", "fdlibm_tan", "fields", "forever", "framed", "free", "hex", "hexd", "host_fail", "host_why", "i32", "iabs", "iadd", "imul", "in", "in_par", "ineg", "int_share", "isub", "live", "memo_clear", "mod", "none", "nrd", "nwr", "on_pool", "out", "par_ahead", "par_always", "par_items", "par_runs", "par_say", "par_worth", "pool_arg", "pool_busy", "pool_done", "pool_fn", "pool_gen", "pool_go", "pool_live", "pool_loop", "pool_m", "pool_n", "pool_ready", "pool_run", "range_job", "rd", "rding", "run", "share", "share_cap", "share_forever", "share_n", "share_no", "share_st", "shared", "shares", "sites", "split_give", "split_hold", "stack", "stack_below", "stack_copy", "stack_done", "stack_new", "stack_push", "stack_spare", "stop_at", "stopped", "stops", "together_quick", "token", "touch", "unused", "w", "word", "wr", "wrote"];
// The prefixes this file puts a number after (lab_m3), or with true any
// name (lab_print_ and a type's), which a program's own names must not
// start with either (c-names.test.ts checks both lists against this file).
export const C_OWN_PREFIXES: [string, boolean][] = [["c", false], ["calls_", false], ["grid_job_", false], ["sp_job", false], ["sp_rows", false], ["grid_work_", false], ["Store_t", false], ["Table_t", false], ["array_at_a", false], ["array_atb_a", false], ["array_open_a", false], ["array_itemOpen_a", false], ["array_itemb_a", false], ["array_putOpen_a", false], ["array_putSlow_a", false], ["open_a", false], ["opened_a", false], ["array_c", true], ["array_clength_a", false], ["array_cnew_a", false], ["array_empty_a", false], ["array_first_a", false], ["array_get_a", false], ["array_getb_a", false], ["array_has_a", false], ["array_items_a", false], ["array_length_a", false], ["array_lengthb_a", false], ["array_of_a", false], ["array_ofBytes_a", false], ["array_ofItems_a", false], ["array_peek_a", false], ["array_pushFront_a", false], ["array_push_a", false], ["array_rangeF_a", false], ["array_range_a", false], ["array_replaceAt_a", false], ["array_rest_a", false], ["array_slice_a", false], ["b", false], ["both_", true], ["both_alone_", true], ["both_job_", true], ["both_one_", true], ["both_quick_", true], ["both_r_", true], ["both_top_", true], ["chunks_job_", true], ["chunks_work_", true], ["host_", true], ["m", false], ["merge_t", false], ["par_", true], ["print_", true], ["range_", true], ["range_work_", true], ["read_", true], ["s", false], ["split_", true], ["table_at_t", false], ["table_atb_t", false], ["table_empty_t", false], ["table_entries_t", false], ["table_has_t", false], ["table_put_t", false], ["table_remove_t", false], ["table_size_t", false], ["together_job_", true], ["together_one_", true], ["together_quick_", true], ["together_work_", true]];
import { runtime } from "./wasm-rt.ts";
import type { HostOps } from "./core-rt.ts";
import { hostCName as hostName, type Shape } from "../../ters/src/lang/hosts.ts";
const UOPS: Partial<Record<Op, string>> = { uadd: "+", usub: "-", umul: "*", uand: "&", uor: "|", uxor: "^" };
const U64OPS: Partial<Record<Op, string>> = { u64add: "+", u64sub: "-", u64mul: "*", u64and: "&", u64or: "|", u64xor: "^" };
import { SITES, STOPS } from "./stops.ts";
import { fails, isDual, isFloat32, keyList, listSteps, isArray, isTable, isData, isFn, isRecord, kids, mapKids, OPS, poolHeld, type AType, type TType, type DType, type FType, type LType, type CoreIR, type Op, type RType, type SExpr, type SFunc } from "./scalar.ts";
import { frames } from "./frames.ts";
import { notesC, WHY_C, type Notes } from "./allocations.ts";
import { gpuDraws, type DrawSite, type Leaf } from "./gpu-draws.ts";
import { found } from "./sexpr.ts";

// The most nodes a lending function calling nothing of the program's has
// to be marked inline (C317).
const SMALL_LEAF = 40;
// What a C compiler needs to keep the evaluator's numbers. -fwrapv: fdlibm
// shifts signed ints past their top bit (pow's test for an odd exponent).
// Two that change no answer (I3044): nothing reads the errno a math
// function sets, and told so, cc calls exp once where a gradient has it
// three times; and GCC puts a function of 30 steps where it is called, as
// at -O3, and not only one of 15. Glider's motes passed a record through
// memory twice each, which stalled on reading back what it had just
// written: 5 times as slow. Clang takes --param and does nothing with it.
export const CFLAGS = ["-std=c99", "-O2", "-ffp-contract=off", "-fwrapv", "-fno-math-errno", "--param", "max-inline-insns-auto=30"];

// and, or: both sides, as WebAssembly's i32.and (a side may hold cells
// its call owns, which skipping it would leak), on Bools that are 0 or 1.
const INFIX: Partial<Record<Op, string>> = {
  add: "+", sub: "-", mul: "*", div: "/", less: "<", equal: "==", beq: "==", and: "&", or: "|", iless: "<", ieq: "==",
};
// An Int in 32 bits (C163, the plain profile's; C66c's in shaders): an
// int32_t, wrapped as WebAssembly's i32 wraps, and past 32 bits it spends
// the fuel, as a budget running out does (js-scalar.ts, wasm-rt.ts).
const INT32_C: Partial<Record<Op, string>> = {
  iadd: "static int32_t lab_iadd(int32_t a, int32_t b) { int64_t r = (int64_t)a + b; if (r > INT32_MAX || r < INT32_MIN) lab_fuel = -1; return (int32_t)(uint32_t)r; }",
  isub: "static int32_t lab_isub(int32_t a, int32_t b) { int64_t r = (int64_t)a - b; if (r > INT32_MAX || r < INT32_MIN) lab_fuel = -1; return (int32_t)(uint32_t)r; }",
  imul: "static int32_t lab_imul(int32_t a, int32_t b) { int64_t r = (int64_t)a * b; if (r > INT32_MAX || r < INT32_MIN) lab_fuel = -1; return (int32_t)(uint32_t)r; }",
  ineg: "static int32_t lab_ineg(int32_t a) { if (a == INT32_MIN) lab_fuel = -1; return (int32_t)(0u - (uint32_t)a); }",
  iabs: "static int32_t lab_iabs(int32_t a) { if (a == INT32_MIN) lab_fuel = -1; return a < 0 ? (int32_t)(0u - (uint32_t)a) : a; }",
};
const LIBM: Partial<Record<Op, string>> = { sqrt: "sqrt", abs: "fabs", floor: "floor" };
const FDLIBM: Partial<Record<Op, string>> = {
  sin: "lab_fdlibm_sin", cos: "lab_fdlibm_cos", tan: "lab_fdlibm_tan", exp: "lab_fdlibm_exp", log: "lab_fdlibm_log", pow: "lab_fdlibm_pow", atan2: "lab_fdlibm_atan2",
};
// The same functions from the platform's libm (C144).
const PLATFORM: Partial<Record<Op, string>> = { sin: "sin", cos: "cos", tan: "tan", exp: "exp", log: "log", pow: "pow", atan2: "atan2" };
const PRINTED = new Set<SExpr["k"]>([
  "num", "bool", "local", "let", "if", "op", "call", "make", "get", "budget", "new", "list", "field", "tag", "case",
  "closure", "cap", "apply", "fail", "attempt", "set", "zero", "int", "text", "rt", "abort", "handle", "world", "released",
]);
// std's Array's runtime functions, one copy per item type (scalar.ts).
const ARRAY_FN = /^array\.(\w+)\.a(\d+)$/;
// The library's `grid found` (neighbours on a grid), which gridC writes.
const GRID_FOUND = PRELUDE_DEFS["grid found"];
// The library's `strided products` (contracted's one pair of axes), which
// stridedProductsC writes.
const STRIDED_PRODUCTS = PRELUDE_DEFS["strided products"];
// Each item's sum as the definition adds it, from 0 and one product at a
// time in order, but two rows' by four columns' at once (C306): eight
// sums in turn, each waiting on its own last add only, and each a's and
// b's item read once for all four or both. A sum reading past either
// end has no item there: 0.
const PRODUCTS_C = `#ifndef LAB_PRODUCTS_C
#define LAB_PRODUCTS_C
static int lab_sp_in(int64_t at, int64_t step, int64_t count, int64_t n) {
  if (count <= 0) return 1;
  if (at < 0 || at >= n) return 0;
  __int128 last = (__int128)at + (__int128)(count - 1) * step;
  return last >= 0 && last < n;
}
static double lab_sp_one(const double *x, int64_t a, int64_t sa, const double *y, int64_t b, int64_t sb, int64_t count) {
  double s = 0;
  for (int64_t k = 0; k < count; k++, a += sa, b += sb) s = s + x[a] * y[b];
  return s;
}
static void lab_sp_eight(const double *x, int64_t a0, int64_t a1, int64_t sa, const double *y, const int64_t *b, int64_t sb, int64_t count, double *o0, double *o1) {
  double s00 = 0, s01 = 0, s02 = 0, s03 = 0, s10 = 0, s11 = 0, s12 = 0, s13 = 0;
  int64_t b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3];
  for (int64_t k = 0; k < count; k++, a0 += sa, a1 += sa, b0 += sb, b1 += sb, b2 += sb, b3 += sb) {
    double u = x[a0], v = x[a1], p = y[b0], q = y[b1], w = y[b2], z = y[b3];
    s00 = s00 + u * p; s01 = s01 + u * q; s02 = s02 + u * w; s03 = s03 + u * z;
    s10 = s10 + v * p; s11 = s11 + v * q; s12 = s12 + v * w; s13 = s13 + v * z;
  }
  o0[0] = s00; o0[1] = s01; o0[2] = s02; o0[3] = s03;
  o1[0] = s10; o1[1] = s11; o1[2] = s12; o1[3] = s13;
}
#endif`;
// The products' rows shared out (C306d): a product with work enough has
// its pairs of rows taken in turn by this thread and threads of its own,
// started at the first such product and kept, as many as the cores less
// one (at most 15; TERS_WORKERS says otherwise). Each item is the same
// sum in the same order whichever thread works it out, so the bits are
// the same. One product at a time uses them: another meanwhile (from a
// map's threads) works its rows alone.
const PRODUCTS_POOL_C = `#ifndef LAB_PRODUCTS_POOL_C
#define LAB_PRODUCTS_POOL_C
#define LAB_SP_WORK ((uint64_t)1 << 18)
#ifdef _WIN32
#define LAB_SP_CORES (pthread_num_processors_np() - 1)
#else
#define LAB_SP_CORES (sysconf(_SC_NPROCESSORS_ONLN) - 1)
#endif
static pthread_mutex_t lab_sp_one_m = PTHREAD_MUTEX_INITIALIZER, lab_sp_m = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t lab_sp_go = PTHREAD_COND_INITIALIZER, lab_sp_done = PTHREAD_COND_INITIALIZER;
static void (*lab_sp_fn)(void *);
static void *lab_sp_arg;
static unsigned long lab_sp_gen = 0;
static int lab_sp_busy = 0, lab_sp_n = -1;
static void *lab_sp_loop(void *unused) {
  unsigned long seen = 0;
  (void)unused;
  for (;;) {
    pthread_mutex_lock(&lab_sp_m);
    while (lab_sp_gen == seen) pthread_cond_wait(&lab_sp_go, &lab_sp_m);
    seen = lab_sp_gen;
    void (*fn)(void *) = lab_sp_fn;
    void *arg = lab_sp_arg;
    pthread_mutex_unlock(&lab_sp_m);
    fn(arg);
    pthread_mutex_lock(&lab_sp_m);
    if (--lab_sp_busy == 0) pthread_cond_signal(&lab_sp_done);
    pthread_mutex_unlock(&lab_sp_m);
  }
  return 0;
}
static void lab_sp_share(void (*fn)(void *), void *arg) {
  if (pthread_mutex_trylock(&lab_sp_one_m)) { fn(arg); return; }
  if (lab_sp_n < 0) {
    const char *w = getenv("TERS_WORKERS");
    long n = w ? atol(w) : LAB_SP_CORES;
    lab_sp_n = 0;
    for (long k = 0; k < (n > 15 ? 15 : n); k++) { pthread_t t; if (pthread_create(&t, 0, lab_sp_loop, 0)) break; pthread_detach(t); lab_sp_n++; }
  }
  if (lab_sp_n > 0) {
    pthread_mutex_lock(&lab_sp_m);
    lab_sp_fn = fn; lab_sp_arg = arg; lab_sp_busy = lab_sp_n; lab_sp_gen++;
    pthread_cond_broadcast(&lab_sp_go);
    pthread_mutex_unlock(&lab_sp_m);
  }
  fn(arg);
  if (lab_sp_n > 0) {
    pthread_mutex_lock(&lab_sp_m);
    while (lab_sp_busy) pthread_cond_wait(&lab_sp_done, &lab_sp_m);
    pthread_mutex_unlock(&lab_sp_m);
  }
  pthread_mutex_unlock(&lab_sp_one_m);
}
#endif`;
// A product's rows, two at a time, the next pair taken by whichever
// thread is free (suffix names the item type's copy).
const PRODUCTS_ROWS_C = (T: string, suffix: string, one: string, eight: string, none: string) => `#ifndef LAB_PRODUCTS_ROWS${suffix}
#define LAB_PRODUCTS_ROWS${suffix}
typedef struct { const ${T} *xs, *ys; ${T} *out; const int64_t *as, *bs; const char *aok, *bok; uint32_t na, nb, next; int64_t sa, sb, count; } lab_sp_job${suffix};
static void lab_sp_rows${suffix}(void *v) {
  lab_sp_job${suffix} *J = v;
  const ${T} *xs = J->xs, *ys = J->ys;
  const int64_t *bs = J->bs;
  const char *bok = J->bok;
  uint32_t na = J->na, nb = J->nb;
  int64_t sa = J->sa, sb = J->sb, count = J->count;
  for (;;) {
    uint32_t i = __atomic_fetch_add(&J->next, 2, __ATOMIC_RELAXED);
    if (i >= na) return;
    int two = i + 1 < na;
    int64_t a0 = J->as[i], a1 = two ? J->as[i + 1] : 0;
    int ok0 = J->aok[i], ok1 = two && J->aok[i + 1];
    ${T} *o0 = J->out + (size_t)i * nb, *o1 = two ? o0 + nb : 0;
    uint32_t j = 0;
    if (ok0 && ok1) for (; j + 4 <= nb; j += 4) if (bok[j] && bok[j + 1] && bok[j + 2] && bok[j + 3]) ${eight}(xs, a0, a1, sa, ys, bs + j, sb, count, o0 + j, o1 + j); else break;
    for (; j < nb; j++) {
      o0[j] = ok0 && bok[j] ? ${one}(xs, a0, sa, ys, bs[j], sb, count) : ${none};
      if (two) o1[j] = ok1 && bok[j] ? ${one}(xs, a1, sa, ys, bs[j], sb, count) : ${none};
    }
  }
}
#endif`;
// The same at Dual (the numbers module's, C type T): a product's value
// and slope by the product rule, the slope's two terms added first, as
// its · does.
const PRODUCTS_DUAL_C = (T: string) => `#ifndef LAB_PRODUCTS_DUAL_C
#define LAB_PRODUCTS_DUAL_C
#define LAB_SPD_ADD(acc, p, q) do { acc.f0 = acc.f0 + p.f0 * q.f0; acc.f1 = acc.f1 + (p.f0 * q.f1 + p.f1 * q.f0); } while (0)
static ${T} lab_spd_one(const ${T} *x, int64_t a, int64_t sa, const ${T} *y, int64_t b, int64_t sb, int64_t count) {
  ${T} s = { 0, 0 };
  for (int64_t k = 0; k < count; k++, a += sa, b += sb) { ${T} p = x[a], q = y[b]; LAB_SPD_ADD(s, p, q); }
  return s;
}
static void lab_spd_eight(const ${T} *x, int64_t a0, int64_t a1, int64_t sa, const ${T} *y, const int64_t *b, int64_t sb, int64_t count, ${T} *o0, ${T} *o1) {
  ${T} s00 = { 0, 0 }, s01 = { 0, 0 }, s02 = { 0, 0 }, s03 = { 0, 0 }, s10 = { 0, 0 }, s11 = { 0, 0 }, s12 = { 0, 0 }, s13 = { 0, 0 };
  int64_t b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3];
  for (int64_t k = 0; k < count; k++, a0 += sa, a1 += sa, b0 += sb, b1 += sb, b2 += sb, b3 += sb) {
    ${T} u = x[a0], v = x[a1], p = y[b0], q = y[b1], w = y[b2], z = y[b3];
    LAB_SPD_ADD(s00, u, p); LAB_SPD_ADD(s01, u, q); LAB_SPD_ADD(s02, u, w); LAB_SPD_ADD(s03, u, z);
    LAB_SPD_ADD(s10, v, p); LAB_SPD_ADD(s11, v, q); LAB_SPD_ADD(s12, v, w); LAB_SPD_ADD(s13, v, z);
  }
  o0[0] = s00; o0[1] = s01; o0[2] = s02; o0[3] = s03;
  o1[0] = s10; o1[1] = s11; o1[2] = s12; o1[3] = s13;
}
#endif`;
// A place by its cell's key, and its number; sorted by key, then number.
const GRID_C = `#ifndef LAB_GRID_SIDE
#define LAB_GRID_SIDE ((int64_t)1 << 18)
typedef struct { int64_t key; uint32_t i; } lab_grid_entry;
static int lab_grid_order(const void *a, const void *b) {
  const lab_grid_entry *x = a, *y = b;
  return x->key < y->key ? -1 : x->key > y->key ? 1 : x->i < y->i ? -1 : x->i > y->i;
}
#endif`;
// An array of records read and written field by field (columns.ts, C60):
// on C its items stay structs in the buffer, each field read or written in
// its slot.
const COL_FN = /^array\.c(new|length|get(\d+)|set([\d_]+))\.a(\d+)$/;
// untagged-ints.ts's ops on a loop's counts (C207e).
const I64_FN = /^i64\.(eq|less|add|sub|addv|subv|mulv|and|shr|toNumber|box|unbox|small|start|stride|lit|range|rangeSplit|muladdv|mod|walkIn|sum|diff|whole)$/;
// A count stepped past the small Ints: some 2^62 steps, never in practice.
// The size of a Map's or a Set's tree (I2036): fewer than 2^49 nodes fit in memory.
const SMALL_SIZE_C = `static LAB_INLINE lab_int lab__small_size(lab_int x) {
#if defined(__GNUC__)
  if (!LAB_IS_SMALL(x) || x < 0 || x >= INT64_C(1) << 50) __builtin_unreachable();
#endif
  return x;
}`;
const I64_C = `static LAB_COLD void lab__i64_past(void) { fflush(stdout); fputs("a count went past 2^62\\n", stderr); exit(1); }
static inline int lab__i64_near(lab_int x, int bits) { return LAB_IS_SMALL(x) & ((uint64_t)LAB_VAL(x) + (UINT64_C(1) << bits) < UINT64_C(2) << bits); }
static inline int64_t lab__i64_add(int64_t a, int64_t b) { int64_t r = a + b; if (r < lab__min || r > lab__max) lab__i64_past(); return r; }
static inline int64_t lab__i64_sub(int64_t a, int64_t b) { int64_t r = a - b; if (r < lab__min || r > lab__max) lab__i64_past(); return r; }
// An array walk from p by s for n rounds all in an array of length m (C336,
// checked-once.ts): its first index and its last, none when n <= 0.
static inline int lab__walk_in(int64_t m, int64_t p, int64_t s, int64_t n) {
  int64_t last;
  if (n <= 0) return 1;
  if (__builtin_mul_overflow(s, n - 1, &last) || __builtin_add_overflow(p, last, &last)) return 0;
  return p >= 0 && p < m && last >= 0 && last < m;
}`;
// A loop's value stepped (C207i): whether it left the small range.
const I64V_C = `static inline int lab__i64_addv(int64_t a, int64_t b, int64_t *r) { *r = a + b; return *r < lab__min || *r > lab__max; }
static inline int lab__i64_subv(int64_t a, int64_t b, int64_t *r) { *r = a - b; return *r < lab__min || *r > lab__max; }
static inline int lab__i64_mulv(int64_t a, int64_t b, int64_t *r) { return __builtin_mul_overflow(a, b, r) || *r < lab__min || *r > lab__max; }`;
// A range's items as one int64 (C207p, range-choices.ts): the next in the
// low 31 bits, the end in the 31 above, the range's length as `range`
// takes it (2^31 items or more, tens of gigabytes as a list, out of memory). Split (C43): only the items a thread's run keeps, counting how
// many there were, as lab_split_N does for a list.
const i64RangeC = (split: boolean) => `static inline int64_t lab__i64_range(double x) {
  double m = x != x || x <= 0 ? 0 : floor(x);
  if (m > INT32_MAX) lab_oom();
  return (int64_t)m << 31;
}${split ? `
static int64_t lab__i64_range_split(double x) {
  int64_t n = lab__i64_range(x) >> 31, j = lab__split, hi = lab__split_hi;
  if (j < 0) return n << 31;
  lab__split = lab__split2; lab__split_hi = lab__split2_hi; lab__split2 = -1;
  if (lab__seen < 0) lab__seen = n; else lab__seen2 = n;
  return j < n ? ((hi < n ? hi : n) << 31) | j : 0;
}` : ""}`;
// The runs a search is cut into past its first (items 0 and 0), for n
// items at its first choice and m at its second, where a run for each pair
// would be too many, each making both lists again (I9071): as compiled
// JavaScript's planOf and piece (branches-rt.ts). How many, and with room
// for them, each run's items: the first choice's from ji to before ih, the
// second's from jj to before jh.
const planC = `#define LAB_PAIRS 256
#define LAB_GROUPS 64
static int64_t lab__plan(int64_t n, int64_t m, int64_t *ji, int64_t *ih, int64_t *jj, int64_t *jh) {
  int64_t u = 0, i, j, step;
#define LAB_RUN(a, b, c, d) { if (ji) { ji[u] = a; ih[u] = b; jj[u] = c; jh[u] = d; } u++; }
  if (n < LAB_GROUPS) {
    int64_t ways = (LAB_GROUPS + n - 1) / n;
    step = (m + ways - 1) / ways;
    for (i = 0; i < n; i++) for (j = 0; j < m; j += step)
      if (i || j || step > 1) LAB_RUN(i, i + 1, i || j ? j : 1, j + step >= m ? INT64_MAX : j + step)
    return u;
  }
  step = (n + LAB_GROUPS - 1) / LAB_GROUPS;
  if (m > 1) LAB_RUN(0, 1, 1, INT64_MAX)
  for (i = 1; i < n; i += step) LAB_RUN(i, i + step, 0, INT64_MAX)
  return u;
#undef LAB_RUN
}`;
// std's Table's runtime functions, one copy per table type (C63h).
const TABLE_FN = /^table\.(\w+)\.t(\d+)(?:\.e(\d+))?$/;
const LIST_TEXT = "std.list<type.string<>>", OPTION_TEXT = "std.optional<type.string<>>", OPTION_INT = "std.optional<type.int<>>", LIST_INT = "std.list<type.int<>>", BYTES_T = "std.bytes<>", FILE_INFO_T = "std.file info<>", FILE_KIND_T = "std.file kind<>", LOCALE_T = "std.locale<>", OPTION_BYTES = "std.optional<std.bytes<>>";

// The runtime of counted cells. A null cell (a box's value before the
// search sets it) is never counted.
// With threads (L101, `par:map`), each thread has its own status, cells
// and free lists (TL), and a cell another thread may hold too has the top
// bit of its count set (lab_share) and its count changed atomically.
// A fold's stack (C327d): pushed in place while one holds it, otherwise
// first copied, as a cell is. Its first values in its own cell (88 bytes,
// from the free lists): most folds go no deeper than eight.
const stackC = (TL: string) => `#define LAB_STACK_IN 8
typedef struct { lab_cell h; uint32_t n, cap; lab_cell **it; lab_cell *in[LAB_STACK_IN]; } lab_stack;
// A stack with room for its first LAB_STACK_IN values in its own cell,
// then malloc's.
static lab_stack *lab_stack_new(uint32_t n, uint16_t type) {
  lab_stack *s = lab_new(sizeof(lab_stack), type, 0);
  s->n = 0; s->cap = LAB_STACK_IN; s->it = s->in;
  if (n > LAB_STACK_IN) { s->cap = n; s->it = malloc(n * sizeof *s->it); if (!s->it) lab_oom(); }
  return s;
}
static lab_cell *lab_stack_copy(lab_cell *c, uint32_t n, uint32_t room, uint16_t type) {
  lab_stack *o = (lab_stack *)c, *s = lab_stack_new(n + room, type);
  for (uint32_t k = 0; k < n; k++) s->it[k] = lab_dup(o->it[k]);
  s->n = n; s->h.tag = n != 0;
  return (lab_cell *)s;
}
static lab_cell *lab_stack_below(lab_cell *c, uint16_t type) { return lab_stack_copy(c, c->tag ? ((lab_stack *)c)->n - 1 : 0, 0, type); }
// The last stack emptied, kept for the next fold (most folds are shallow:
// scan's average under two values), so a fold makes no cell at all; not
// counted live while it waits.
static ${TL}lab_stack *lab_stack_spare = 0;
static void lab_stack_done(lab_cell *c) {
  if (c->rc == 1 && !c->tag && !lab_stack_spare) { lab_stack_spare = (lab_stack *)c; lab_live--; }
  else lab_drop(c);
}
static lab_cell *lab_stack_push(lab_cell *c, lab_cell *x, uint16_t type) {
  lab_stack *s;
  if (c->rc == 1) s = (lab_stack *)c;
  else if (!c->rc && lab_stack_spare) { s = lab_stack_spare; lab_stack_spare = 0; s->h.type = type; lab_live++; }
  else { s = (lab_stack *)lab_stack_copy(c, c->tag ? ((lab_stack *)c)->n : 0, 1, type); lab_drop(c); }
  if (s->n == s->cap) {
    lab_cell **g = malloc(2 * s->cap * sizeof *g);
    if (!g) lab_oom();
    for (uint32_t k = 0; k < s->n; k++) g[k] = s->it[k];
    if (s->it != s->in) free(s->it);
    s->it = g; s->cap *= 2;
  }
  s->it[s->n++] = x; s->h.tag = 1;
  return (lab_cell *)s;
}`;

// `notes`: the C that counts what is made and where (allocations.ts), or "".
const cellsC = (threads: boolean, notes = "") => {
  const TL = threads ? "_Thread_local " : "";
  return `${notes}typedef struct lab_cell { uint32_t rc; uint16_t type; uint8_t tag, size; } lab_cell;
typedef struct { lab_cell h; void (*code)(void); } lab_closure;
static ${TL}int lab_st = 0; // 1: no answer, 2: aborted, with lab_reason
static ${TL}lab_cell *lab_reason = 0;
static ${TL}int64_t lab_live = 0;
static ${TL}lab_cell **lab_dead = 0;
static ${TL}size_t lab_dead_n = 0, lab_dead_cap = 0;
static void lab_oom(void) { fputs("out of memory\\n", stderr); exit(3); }
// Cells up to 256 bytes come in sizes 8 bytes apart, each with a list of
// the free ones, cut from blocks that are never given back (as Lean's and
// Koka's runtimes keep small objects); a cell's size (in 8s, 0 for a
// bigger one from malloc) sits in its header. Under a sanitizer each is
// malloc's, so it sees every cell.
#if defined(__SANITIZE_ADDRESS__) || defined(LAB_MALLOC)
#define LAB_SIZES 0
#elif defined(__has_feature)
#if __has_feature(address_sanitizer)
#define LAB_SIZES 0
#endif
#endif
#ifndef LAB_SIZES
#define LAB_SIZES 32
#endif
static ${TL}void *lab_unused[LAB_SIZES + 1];
static ${TL}char *lab_block = 0, *lab_block_end = 0;
${threads ? `// Cells one thread frees that another made (G25b): the greenhouse's
// moths, made on the pool's threads each tick and freed on the main one,
// grew the main thread's lists while the pool's threads cut new blocks,
// 270 MB at a night of 2,700 ticks against 5 MB on one thread. A list
// grown past LAB_SPARE is put aside whole, and a thread with an empty
// list takes one put aside before it cuts a block: 17 MB. Put aside in
// smaller lists (4,096), the cells are still in the freeing thread's
// cache and the night ran 15% slower; at 65,536 as fast as before.
// As many lists are put aside as there are (I3037): with room for 64, a
// list that found none took the lock again at every cell freed after, and
// Binary trees at depth 22 took 7.9 s for 5.0.
#ifndef LAB_SPARE
#define LAB_SPARE 65536
#endif
static int64_t lab__blocks = 0; // blocks cut, for TERS_BRANCHES=say
static ${TL}uint32_t lab__unused_n[LAB_SIZES + 1];
static void **lab__spare[LAB_SIZES + 1];
static int lab__spare_n[LAB_SIZES + 1], lab__spare_room[LAB_SIZES + 1];
static pthread_mutex_t lab__spare_m = PTHREAD_MUTEX_INITIALIZER;
static void lab__give(uint8_t k) {
  pthread_mutex_lock(&lab__spare_m);
  int n = lab__spare_n[k];
  if (n == lab__spare_room[k]) {
    lab__spare_room[k] = n ? 2 * n : 64;
    lab__spare[k] = realloc(lab__spare[k], (size_t)lab__spare_room[k] * sizeof(void *));
    if (!lab__spare[k]) lab_oom();
  }
  lab__spare[k][n] = lab_unused[k]; lab_unused[k] = 0; lab__unused_n[k] = 0;
  __atomic_store_n(&lab__spare_n[k], n + 1, __ATOMIC_RELEASE);
  pthread_mutex_unlock(&lab__spare_m);
}
static int lab__take(size_t k) {
  if (!__atomic_load_n(&lab__spare_n[k], __ATOMIC_ACQUIRE)) return 0;
  pthread_mutex_lock(&lab__spare_m);
  int n = lab__spare_n[k];
  if (n) { lab_unused[k] = lab__spare[k][n - 1]; __atomic_store_n(&lab__spare_n[k], n - 1, __ATOMIC_RELEASE); lab__unused_n[k] = LAB_SPARE + 1; }
  pthread_mutex_unlock(&lab__spare_m);
  return n != 0;
}
` : ""}static void *lab_new(size_t size, uint16_t type, uint8_t tag) {
  size_t k = (size + 7) >> 3;
  lab_cell *c;
  if (k > LAB_SIZES) { c = malloc(size); k = 0; }
  else if (lab_unused[k]${threads ? " || lab__take(k)" : ""}) { c = lab_unused[k]; lab_unused[k] = *(void **)c;${threads ? " lab__unused_n[k]--;" : ""} }
  else {
    if (lab_block_end - lab_block < (ptrdiff_t)(8 * k)) { lab_block = malloc(1 << 18); lab_block_end = lab_block ? lab_block + (1 << 18) : 0;${threads ? " __atomic_fetch_add(&lab__blocks, 1, __ATOMIC_RELAXED);" : ""} }
    c = (lab_cell *)lab_block; lab_block += 8 * k;
  }
  if (!c) lab_oom();
  c->rc = 1; c->type = type; c->tag = tag; c->size = (uint8_t)k;
  lab_live++;${notes ? "\n  lab__nt_new(size);" : ""}
  return c;
}
// A cell in its maker's frame (C327e, frames.ts): counted as any other,
// so its fields go at its last drop, but its memory is the frame's.
#define LAB_FRAMED 255
static inline lab_cell *lab_framed(void *m, uint16_t type) {
  lab_cell *c = (lab_cell *)m;
  c->rc = 1; c->type = type; c->tag = 0; c->size = LAB_FRAMED;
  return c;
}
static inline void lab_free(lab_cell *c) {
  if (c->size == LAB_FRAMED) return;
  lab_live--;
#if LAB_SIZES
  uint8_t k = c->size;
  if (k) { *(void **)c = lab_unused[k]; lab_unused[k] = c;${threads ? " if (++lab__unused_n[k] > LAB_SPARE) lab__give(k);" : ""} return; }
#endif
  free(c);
}
${threads ? `#define LAB_SHARED 0x80000000u
// A count is read plainly: only its shared bit decides, and that bit
// changes only while one thread runs (lab_share, lab_unshare); a count
// without it is this thread's alone. The shared way, atomic, out of line,
// and the rest always in line (I216): GCC kept lab_dup and lab_drop as
// calls, and with atomic loads, rota on one thread took 0.55 s against
// 0.39 s with no threads' counts at all.
#define LAB_RC(c) ((c)->rc)
__attribute__((noinline)) static void lab__dup_shared(lab_cell *c) { __atomic_fetch_add(&c->rc, 1, __ATOMIC_RELAXED); }
__attribute__((noinline)) static int lab__last_shared(lab_cell *c) { return __atomic_sub_fetch(&c->rc, 1, __ATOMIC_ACQ_REL) == LAB_SHARED; }
__attribute__((always_inline)) static inline lab_cell *lab_dup(lab_cell *c) { uint32_t r; if (c && (r = c->rc)) { if (__builtin_expect(!(r & LAB_SHARED), 1)) c->rc = r + 1; else lab__dup_shared(c); } return c; }
__attribute__((always_inline)) static inline int lab__last(lab_cell *c) { uint32_t r = c->rc; if (__builtin_expect(!(r & LAB_SHARED), 1)) { c->rc = r - 1; return r == 1; } return lab__last_shared(c); }` : `#define LAB_RC(c) ((c)->rc)
static inline lab_cell *lab_dup(lab_cell *c) { if (c && c->rc) c->rc++; return c; }
#define lab__last(c) (--(c)->rc == 0)`}
// One count fewer; a cell that has none left waits on lab_dead.
static inline void lab_dec(lab_cell *c) {
  if (c && LAB_RC(c) && lab__last(c)) {
    if (lab_dead_n == lab_dead_cap) { lab_dead_cap = lab_dead_cap ? 2 * lab_dead_cap : 64; lab_dead = realloc(lab_dead, lab_dead_cap * sizeof *lab_dead); if (!lab_dead) lab_oom(); }
    lab_dead[lab_dead_n++] = c;
  }
}
static void lab_fields(lab_cell *c);
// The count taken where it's dropped (C207b); the freeing out of line.
// GCC, inlining it, warns of writing the count of a cell it can't size
// (a constant empty list's), and of freeing a small Int as a pointer, on
// paths the count of 0 and the Int's tag rule out.
#if defined(__GNUC__) && !defined(__clang__)
#pragma GCC diagnostic ignored "-Wstringop-overflow"
#pragma GCC diagnostic ignored "-Wfree-nonheap-object"
#endif
static void lab__dead(lab_cell *c) {
  size_t base = lab_dead_n;
  lab_fields(c);
  lab_free(c);
  while (lab_dead_n > base) { lab_cell *d = lab_dead[--lab_dead_n]; lab_fields(d); lab_free(d); }
}
static inline void lab_drop(lab_cell *c) { if (c && LAB_RC(c) && lab__last(c)) lab__dead(c); }`;
};

// Marking what a map's items and function reach as shared (L101), before
// any other thread sees it: each cell's top bit, its fields' through
// lab_shares (made with lab_fields). A table or a box can't be shared (its
// store is changed in place), and lab_share_no says one was met: the map
// then runs on one thread.
// lab_forever marks a definition's value the same way, but as never
// counted (a count of 0, as a constant's): held for good, read by every
// thread with no count changed (round 13 P3).
// lab_share_no is each thread's own: a call run in two halves marks what it
// gives away on a pool's thread too, at the same time as others (I1606).
// lab_in_par: inside a job; lab_on_pool: on one of the pool's threads.
const SHARE_C = `static _Thread_local int lab_in_par = 0, lab_on_pool = 0;
static _Thread_local int lab_share_no = 0;
static _Thread_local lab_cell **lab_share_st = 0;
static _Thread_local size_t lab_share_n = 0, lab_share_cap = 0;
static _Thread_local int lab_share_forever = 0;
static _Thread_local lab_cell **lab_mk = 0;
static _Thread_local size_t lab_mk_n = 0, lab_mk_cap = 0;
static void lab_share(lab_cell *c) {
  if (!c || !c->rc) return;
  if (lab_share_forever) c->rc = 0;
  else if (c->rc & LAB_SHARED) return;
  else {
    c->rc |= LAB_SHARED;
    if (lab_mk_n == lab_mk_cap) { lab_mk_cap = lab_mk_cap ? 2 * lab_mk_cap : 64; lab_mk = realloc(lab_mk, lab_mk_cap * sizeof *lab_mk); if (!lab_mk) lab_oom(); }
    lab_mk[lab_mk_n++] = c;
  }
  if (lab_share_n == lab_share_cap) { lab_share_cap = lab_share_cap ? 2 * lab_share_cap : 64; lab_share_st = realloc(lab_share_st, lab_share_cap * sizeof *lab_share_st); if (!lab_share_st) lab_oom(); }
  lab_share_st[lab_share_n++] = c;
}
static inline void lab_int_share(lab_int x) { if (!LAB_IS_SMALL(x)) lab_share((lab_cell *)LAB_BIG(x)); }
static void lab_shares(lab_cell *c);
static void lab_shared(void) { while (lab_share_n) lab_shares(lab_share_st[--lab_share_n]); }
static void lab_forever(lab_cell *c) { lab_share_forever = 1; lab_share(c); lab_shared(); lab_share_forever = 0; }
// The cells marked since \`from\` counted by this thread alone again, once
// the threads are done with them (I216): a search or a map whose job is
// over, still holding what it shared, so each is live. Else every later
// count of them, by one thread too, is an atomic one: rota's \`needed\`
// counted each person and table so for the rest of the run.
static void lab_unshare(size_t from) { while (lab_mk_n > from) { lab_cell *c = lab_mk[--lab_mk_n]; c->rc &= ~LAB_SHARED; } }
// And while a count's job runs, the cells marked aren't counted at all
// (I216): a count of 0, as lab_forever's, put back once every thread is
// done. The job only reads them: what it makes of them it frees before it
// ends (lab__dead frees what dies at once), and its answers are Ints, so
// nothing made holds them after. Else the threads fight over the counts of
// what they all read: rota's plan, 2 threads slower than 1.
static _Thread_local uint32_t *lab_fz = 0;
static _Thread_local size_t lab_fz_cap = 0;
static void lab_freeze(void) {
  if (lab_fz_cap < lab_mk_n) { lab_fz_cap = lab_mk_n; lab_fz = realloc(lab_fz, lab_fz_cap * sizeof *lab_fz); if (!lab_fz) lab_oom(); }
  for (size_t k = 0; k < lab_mk_n; k++) { lab_fz[k] = lab_mk[k]->rc; lab_mk[k]->rc = 0; }
}
static void lab_thaw(void) { for (size_t k = 0; k < lab_mk_n; k++) lab_mk[k]->rc = lab_fz[k]; }
// A map whose answers hold cells is frozen too (C266): its answers are
// what it makes that lives on, so once thawed, each count it didn't take
// of what it shares is taken by walking them (lab__hold), in what it made
// (each cell once) down to what it shares (still marked): each such
// reference one count more. Its own items and function are given back
// after, as ever.
static _Thread_local lab_cell **lab__hd = 0, **lab__hs = 0;
static _Thread_local size_t lab__hd_n = 0, lab__hd_cap = 0, lab__hs_n = 0, lab__hs_cap = 0;
static void lab__holds(lab_cell *c);
static int lab__hseen(lab_cell *c) {
  if (2 * (lab__hs_n + 1) > lab__hs_cap) {
    size_t cap = lab__hs_cap ? 2 * lab__hs_cap : 256;
    lab_cell **was = lab__hs, **t = calloc(cap, sizeof *t);
    if (!t) lab_oom();
    for (size_t k = 0; k < lab__hs_cap; k++) if (was[k]) { size_t h = ((uintptr_t)was[k] >> 4) * 0x9E3779B97F4A7C15ull & (cap - 1); while (t[h]) h = (h + 1) & (cap - 1); t[h] = was[k]; }
    free(was); lab__hs = t; lab__hs_cap = cap;
  }
  size_t h = ((uintptr_t)c >> 4) * 0x9E3779B97F4A7C15ull & (lab__hs_cap - 1);
  while (lab__hs[h]) { if (lab__hs[h] == c) return 1; h = (h + 1) & (lab__hs_cap - 1); }
  lab__hs[h] = c; lab__hs_n++;
  return 0;
}
static void lab__hold(lab_cell *c) {
  if (!c || !c->rc) return;
  if (c->rc & LAB_SHARED) { c->rc++; return; }
  // Held by one reference, this one, it is met once: no need to note it
  // as seen (G25b: the greenhouse's 2,000 moths' new cells each tick, put
  // in the set and the set cleared for each job, 4% of a tick).
  if (c->rc != 1 && lab__hseen(c)) return;
  if (lab__hd_n == lab__hd_cap) { lab__hd_cap = lab__hd_cap ? 2 * lab__hd_cap : 64; lab__hd = realloc(lab__hd, lab__hd_cap * sizeof *lab__hd); if (!lab__hd) lab_oom(); }
  lab__hd[lab__hd_n++] = c;
}
static inline void lab__int_hold(lab_int x) { if (!LAB_IS_SMALL(x)) lab__hold((lab_cell *)LAB_BIG(x)); }
static void lab__held(void) {
  while (lab__hd_n) lab__holds(lab__hd[--lab__hd_n]);
  if (lab__hs_n) { memset(lab__hs, 0, lab__hs_cap * sizeof *lab__hs); lab__hs_n = 0; }
}`;

// The threads a map's items are shared out on (L101): started at the
// first map worth it and kept, as many as the cores less one (or
// TERS_WORKERS), each running every job given to lab_pool_run beside the
// thread that gave it. A map met on one of them, or inside a job, stays
// on its thread. With TERS_BRANCHES=say, how many items they ran is said
// at the exit, as compiled JavaScript says it (branches-rt.ts).
// With how many threads it starts (L280e): cores less one, at most 15,
// or as many as its choices hold (at most 64); TERS_WORKERS says otherwise.
// A held count is the same on every system.
const poolC = (held: number | undefined) => `${held !== undefined ? `#define LAB_POOL_HELD ${held}` : `#ifdef _WIN32
#define LAB_POOL_HELD (pthread_num_processors_np() - 1)
#else
#define LAB_POOL_HELD (sysconf(_SC_NPROCESSORS_ONLN) - 1)
#endif`}
#define LAB_POOL_MAX ${held === undefined ? 15 : 64}
${POOL_C}`;
// A thread's stack (C296): on Windows the size given to a thread is what
// it commits at once, so threads take the program's own reserve instead,
// which ters native sets as large (`-Wl,--stack`).
const PTHREAD_STACK = `#ifdef _WIN32
#define LAB_STACK(a, n) ((void)(a), (void)(n), 0)
#else
#define LAB_STACK(a, n) pthread_attr_setstacksize(a, n)
#endif`;
// Windows (C296): the console in UTF-8, the standard streams' bytes as
// written (no \\r before \\n), and the arguments as UTF-8 from the wide
// command line, as Node reads them.
const WIN_START = `#ifdef _WIN32
#include <io.h>
__declspec(dllimport) int __stdcall SetConsoleOutputCP(unsigned);
__declspec(dllimport) wchar_t *__stdcall GetCommandLineW(void);
__declspec(dllimport) wchar_t **__stdcall CommandLineToArgvW(const wchar_t *, int *);
__declspec(dllimport) int __stdcall WideCharToMultiByte(unsigned, unsigned long, const wchar_t *, int, char *, int, const char *, int *);
static void lab__win_start(int *argc, char ***argv) {
  SetConsoleOutputCP(65001);
  _setmode(_fileno(stdin), 0x8000); _setmode(_fileno(stdout), 0x8000); _setmode(_fileno(stderr), 0x8000);
  int n = 0;
  wchar_t **w = CommandLineToArgvW(GetCommandLineW(), &n);
  if (!w) return;
  char **a = malloc(((size_t)n + 1) * sizeof *a);
  if (!a) return;
  for (int k = 0; k < n; k++) {
    int m = WideCharToMultiByte(65001, 0, w[k], -1, 0, 0, 0, 0);
    if (!(a[k] = malloc(m > 0 ? (size_t)m : 1))) return;
    if (m > 0) WideCharToMultiByte(65001, 0, w[k], -1, a[k], m, 0, 0); else a[k][0] = 0;
  }
  a[n] = 0;
  *argc = n; *argv = a;
}
#endif`;
const POOL_C = `static int64_t lab_par_items = 0;
static void lab_par_say(void) { fprintf(stderr, "items on threads: %lld\\nblocks cut: %lld\\n", (long long)__atomic_load_n(&lab_par_items, __ATOMIC_RELAXED), (long long)__atomic_load_n(&lab__blocks, __ATOMIC_RELAXED)); }
static pthread_mutex_t lab_pool_m = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t lab_pool_go = PTHREAD_COND_INITIALIZER, lab_pool_done = PTHREAD_COND_INITIALIZER;
static void (*lab_pool_fn)(void *);
static void *lab_pool_arg;
static unsigned long lab_pool_gen = 0;
static int lab_pool_busy = 0, lab_pool_n = -1;
static int64_t lab_pool_live = 0;
static void *lab_pool_loop(void *unused) {
  unsigned long seen = 0;
  (void)unused;
  lab_in_par = lab_on_pool = 1;
  for (;;) {
    pthread_mutex_lock(&lab_pool_m);
    while (lab_pool_gen == seen) pthread_cond_wait(&lab_pool_go, &lab_pool_m);
    seen = lab_pool_gen;
    void (*fn)(void *) = lab_pool_fn;
    void *arg = lab_pool_arg;
    pthread_mutex_unlock(&lab_pool_m);
    int64_t live = lab_live;
    fn(arg);
    pthread_mutex_lock(&lab_pool_m);
    lab_pool_live += lab_live - live;
    if (--lab_pool_busy == 0) pthread_cond_signal(&lab_pool_done);
    pthread_mutex_unlock(&lab_pool_m);
  }
  return 0;
}
static int lab_pool_ready(void) {
  if (lab_in_par) return 0;
  if (lab_pool_n < 0) {
    const char *w = getenv("TERS_WORKERS");
    long n = w ? atol(w) : LAB_POOL_HELD;
    pthread_attr_t a;
    lab_pool_n = 0;
    if (getenv("TERS_BRANCHES") && !strcmp(getenv("TERS_BRANCHES"), "say")) atexit(lab_par_say);
    pthread_attr_init(&a);
    LAB_STACK(&a, sizeof(void *) == 8 ? (size_t)1 << 28 : (size_t)1 << 24);
    for (long k = 0; k < (n > LAB_POOL_MAX ? LAB_POOL_MAX : n); k++) { pthread_t t; if (pthread_create(&t, &a, lab_pool_loop, 0)) break; pthread_detach(t); lab_pool_n++; }
  }
  return lab_pool_n > 0;
}
static void lab_pool_run(void (*fn)(void *), void *arg) {
  pthread_mutex_lock(&lab_pool_m);
  lab_pool_fn = fn; lab_pool_arg = arg; lab_pool_busy = lab_pool_n; lab_pool_gen++;
  pthread_cond_broadcast(&lab_pool_go);
  pthread_mutex_unlock(&lab_pool_m);
  lab_in_par = 1;
  fn(arg);
  lab_in_par = 0;
  pthread_mutex_lock(&lab_pool_m);
  while (lab_pool_busy) pthread_cond_wait(&lab_pool_done, &lab_pool_m);
  lab_live += lab_pool_live; lab_pool_live = 0;
  pthread_mutex_unlock(&lab_pool_m);
}
// Items that took a millisecond on this thread are worth sharing.
// Or, for a map's items, when the items done so far say all of them
// would take a millisecond (examples/herd: a map each tick of some 6 ms,
// which waited a millisecond of every tick on this thread). Asked after
// 1, 2, 4, 8 … items, not after each: the clock read after every item of
// maps that stay on this thread was 0.6 s of a greenhouse night (C266).
static int lab_par_ahead(const struct timespec *t0, int64_t done, int64_t n) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return ((double)(t.tv_sec - t0->tv_sec) * 1e3 + (double)(t.tv_nsec - t0->tv_nsec) / 1e6) * (double)n >= (double)done;
}
// A call held on the threads (L280h) is made with this set: the job
// reads it, clears it (so the calls inside its items don't see it), and
// shares from its first items, its clock started an hour back.
static _Thread_local int lab_par_always = 0, lab_par_runs = 0;
static int lab_par_worth(const struct timespec *t0) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (double)(t.tv_sec - t0->tv_sec) * 1e3 + (double)(t.tv_nsec - t0->tv_nsec) / 1e6 >= 1;
}`;

const RANGE_C = `#define LAB_RUN 4096
typedef struct { void *a; int64_t n, next; } lab_range_job;`;

// Divide and conquer on the threads (C61e3, scalar.ts `par:both`): a
// function's two calls of itself, the second pushed where any thread may
// take it, the first made here, then the second waited for, or made here
// if no thread took it; while waiting, this thread makes others'. The top
// call starts every thread of the pool (lab_pool_run) serving the pushed
// calls till it is done; below LAB_DC_MAX levels the calls are made as
// written. A call that failed anywhere marks the whole run failed, and the
// top makes its two calls again here, in turn, as the evaluator would.
const dcC = (fuelled: boolean) => `typedef struct lab_dc_task { void (*run)(struct lab_dc_task *); struct lab_dc_task *next; int state, depth; } lab_dc_task;
#define LAB_DC_MAX 8
static pthread_mutex_t lab_dc_m = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t lab_dc_c = PTHREAD_COND_INITIALIZER;
static lab_dc_task *lab_dc_stack = 0;
static int lab_dc_done = 0, lab_dc_failed = 0;
static _Thread_local int lab_dc_depth = 0;
static inline int lab_dc_on(void) { return lab_dc_depth ? lab_dc_depth < LAB_DC_MAX && !__atomic_load_n(&lab_dc_failed, __ATOMIC_RELAXED) : lab_pool_n != 0 && !lab_in_par${fuelled ? " && lab_fuel == INFINITY" : ""} && lab_pool_ready(); }
static void lab_dc_push(lab_dc_task *t) {
  pthread_mutex_lock(&lab_dc_m);
  t->next = lab_dc_stack; lab_dc_stack = t;
  pthread_cond_broadcast(&lab_dc_c);
  pthread_mutex_unlock(&lab_dc_m);
}
static lab_dc_task *lab_dc_take(void) { lab_dc_task *t = lab_dc_stack; if (t) { lab_dc_stack = t->next; t->state = 1; } return t; }
static void lab_dc_go(lab_dc_task *t) {
  int d = lab_dc_depth;
  lab_dc_depth = t->depth; t->run(t); lab_dc_depth = d;
  if (lab_on_pool) __atomic_fetch_add(&lab_par_items, 1, __ATOMIC_RELAXED);
  pthread_mutex_lock(&lab_dc_m);
  t->state = 2;
  pthread_cond_broadcast(&lab_dc_c);
  pthread_mutex_unlock(&lab_dc_m);
}
static void lab_dc_join(lab_dc_task *t) {
  pthread_mutex_lock(&lab_dc_m);
  if (t->state == 0) {
    lab_dc_task **p = &lab_dc_stack;
    while (*p != t) p = &(*p)->next;
    *p = t->next; t->state = 1;
    pthread_mutex_unlock(&lab_dc_m);
    int d = lab_dc_depth;
    lab_dc_depth = t->depth; t->run(t); lab_dc_depth = d;
    return;
  }
  while (t->state != 2) {
    lab_dc_task *s = lab_dc_take();
    if (s) { pthread_mutex_unlock(&lab_dc_m); lab_dc_go(s); pthread_mutex_lock(&lab_dc_m); }
    else pthread_cond_wait(&lab_dc_c, &lab_dc_m);
  }
  pthread_mutex_unlock(&lab_dc_m);
}
static void lab_dc_serve(void) {
  pthread_mutex_lock(&lab_dc_m);
  while (!lab_dc_done) {
    lab_dc_task *s = lab_dc_take();
    if (s) { pthread_mutex_unlock(&lab_dc_m); lab_dc_go(s); pthread_mutex_lock(&lab_dc_m); }
    else pthread_cond_wait(&lab_dc_c, &lab_dc_m);
  }
  pthread_mutex_unlock(&lab_dc_m);
}
static void lab_dc_finish(void) {
  pthread_mutex_lock(&lab_dc_m);
  lab_dc_done = 1;
  pthread_cond_broadcast(&lab_dc_c);
  pthread_mutex_unlock(&lab_dc_m);
}`;

export interface CProgram { c: string; names: Map<number, string>; refused: Map<number, string>; notes?: Notes }

// Where an answer that isn't there goes: the attempt's label, the locals
// it keeps, and how many temporaries were waiting when it began.
interface Target { label: string; keep: Set<number>; pending: number }

// `harness`: a main that reads calls from standard input, one a line (the
// function's index, then its inputs), and prints each answer the same way,
// then how many cells are left: how the tests compare with the evaluator.
// A Float64 is its bits in hex, a Bool 0 or 1, a record its fields, data
// its case's number then its fields; a function with one answer or none
// prints `?` first when it has none.
// `main`: the definition to run as the program, with the arguments (a
// List Text) if it takes them, on a thread with a big stack (1 GiB of
// address space, used only as deep as the program goes); its Int or Float64
// is the exit code, and an Abort's reason goes to standard error, with 1.
// `math`: where sin, cos, tan, exp, log, pow and atan2 come from: the
// platform's libm (the default), or V8's fdlibm carried in the program, the
// same bits as Node's Math (the agreement tests).
// A program's own operation, performed (scalar.ts): its effect and number.
const isPerform = (fn: string) => fn.startsWith("perform:");
// A program's own handler of operations answered at once (L213c4): its
// cases pushed while the code it handles runs, and a perform's case the
// nearest's (scalar.ts handleOps with `handlers`).
const STACK = /^(hpush|hpop|handler|hnear|hhas|htake|hrest|hgive|hdepth|hcut|hdown|hdrop|hlift|hland|hoff|hon|hfrom|hat|hcatch|hcaught|hcatches|hclear):([^:]+)(?::(\d+))?$/;
// The stack functions WebAssembly's scheduler adds (effects step 4c2),
// c-rt.ts `handlers.more`, by the kind, each given the effect's number
// and then its arguments.
const STACK_MORE: Record<string, string> = { hnear: "lab_handlers_near", hdepth: "lab_handlers_depth", hcut: "lab_handlers_cut", hdown: "lab_handlers_down", hdrop: "lab_handlers_drop", hlift: "lab_handlers_lift", hland: "lab_handlers_land", hoff: "lab_handlers_off", hon: "lab_handlers_on", hfrom: "lab_handlers_from", hat: "lab_handlers_at", hcatch: "lab_handlers_catch", hcaught: "lab_handlers_caught", hcatches: "lab_handlers_catches", hclear: "lab_handlers_clear" };
const isStack = (fn: string) => STACK.test(fn);
// A wait till a moment (scalar.ts parkTill).
const isPark = (fn: string) => fn === "fpark";
// A map whose function only computes, its items on threads (L101), and a
// together whose actions only compute, its actions so (C201).
// A search split by its first choice (C203): the item a thread's run
// keeps of it, and a search inside that keeps all of its own (scalar.ts).
const isSplit = (fn: string) => fn === "choose.split" || fn === "split.hold" || fn === "split.give";
type SearchHow = "count" | "all" | "first";
const folds = (job: string) => job === "add" || job === "max" || job === "min" || job === "with";
// A call held on the threads (L280h, scalar.ts onThreads): made with
// lab_par_always set, which the job reads and clears.
// And one whose runs are held (L280e), with lab_par_runs set: how many
// runs a thread its items are cut into, or for a fold counting into a
// map (chunksC) how many items a chunk.
const atOnce = (e: SExpr, call: string): string => {
  const h = e.k === "rt" ? e.host : undefined, set = [...(h?.always ? ["lab_par_always = 1"] : []), ...(h?.runs ? [`lab_par_runs = ${h.runs}`] : [])];
  return set.length ? `(${set.join(", ")}, ${call})` : call;
};
const isPar = (fn: string) => fn.startsWith("par:range:") || fn.startsWith("par:chunks:") || fn.startsWith("par:fold:") || fn.startsWith("par:both") || fn === "par:count:search" || fn === "par:all:search" || fn === "par:first:search" || fn === "par:map" || fn === "par:keep" || fn === "par:all" || fn === "par:any" || fn === "par:first" || fn === "par:together";
// What crosses to a C host (L69b1): each shape's type in the program and
// at the host.
const HOST_C: Partial<Record<Shape["k"], { lab: string; host: string }>> = {
  int: { lab: "lab_int", host: "int64_t" }, float: { lab: "double", host: "double" }, text: { lab: "lab_cell *", host: "const char *" },
  bool: { lab: "int32_t", host: "int" }, unit: { lab: "int32_t", host: "void" },
};
// What every host wrapper uses: the host's way to fail (lab_host_fail,
// which hosts/c.c may call), a Text as a C string, and the Abort.
const HOST_RT = `static const char *lab_host_why = 0;
static void lab_host_fail(const char *why) { lab_host_why = why ? why : "no reason given"; }
static char *lab__host_str(lab_cell *t) { char *s = malloc((size_t)LAB_TN(t) + 1); if (!s) lab_oom(); memcpy(s, LAB_TB(t), LAB_TN(t)); s[LAB_TN(t)] = 0; return s; }
static void lab__host_abort(const char *name, const char *what, const char *detail) {
  size_t n = strlen(name) + strlen(what) + strlen(detail) + 16;
  char *s = malloc(n);
  if (!s) lab_oom();
  int k = snprintf(s, n, "the host's %s %s%s", name, what, detail);
  lab_drop(lab_reason);
  lab_reason = lab__text_of(s, (size_t)k);
  free(s);
  lab_st = 2;
}`;

// `hosts`: the program's own operations (core-js.ts hostOpsOf) and its
// hosts/c.c, which answers those nothing in the program handles (L69b1).
// Which cells a page's parts read, and which were written since the page
// was last run again (C199f): a part runs again on each change, but html.ts
// mounts it again only when a cell it read was written, and then its
// elements are new (their animations start again, c-layout.ts).
// On a pool's thread a cell is one its item made and drops: no part or
// formula reads it, so it is left out of these lists, the main thread's.
const readsC = (page: boolean, threads: boolean) => String.raw`
static void **lab_rd, **lab_wr;
static int lab_nrd, lab_crd, lab_rding, lab_nwr, lab_cwr;
static void *lab_touch(void *c) {
  if (lab_rding${threads ? " && !lab_on_pool" : ""}) { if (lab_nrd == lab_crd) { lab_crd = lab_crd ? 2 * lab_crd : 16; lab_rd = realloc(lab_rd, sizeof *lab_rd * (size_t)lab_crd); } lab_rd[lab_nrd++] = c; }
  return c;
}
// Each cell's last write, by a count of writes (C300), for a kept
// formula: a table by the cell's address.
#define LAB_KEEP_FORMULAS 1${page ? "\n#define LAB_PAGE_READS 1" : ""}
static uint64_t lab_epoch = 1, *lab__ev;
static void **lab__ek;
static size_t lab__ecap, lab__en;
static size_t lab__eh(void *p, size_t cap) { uint64_t x = (uint64_t)(uintptr_t)p; x ^= x >> 29; x *= 0x9E3779B97F4A7C15ull; return (size_t)(x >> 32) & (cap - 1); }
static uint64_t lab__eget(void *p) {
  if (!lab__ecap) return 0;
  for (size_t i = lab__eh(p, lab__ecap);; i = (i + 1) & (lab__ecap - 1)) { if (lab__ek[i] == p) return lab__ev[i]; if (!lab__ek[i]) return 0; }
}
static void lab__eset(void *p, uint64_t e) {
  if (2 * (lab__en + 1) > lab__ecap) {
    size_t was = lab__ecap; void **k = lab__ek; uint64_t *v = lab__ev;
    lab__ecap = was ? 2 * was : 64; lab__ek = calloc(lab__ecap, sizeof *lab__ek); lab__ev = calloc(lab__ecap, sizeof *lab__ev);
    if (!lab__ek || !lab__ev) lab_oom();
    for (size_t j = 0; j < was; j++) if (k[j]) { size_t i = lab__eh(k[j], lab__ecap); while (lab__ek[i]) i = (i + 1) & (lab__ecap - 1); lab__ek[i] = k[j]; lab__ev[i] = v[j]; }
    free(k); free(v);
  }
  size_t i = lab__eh(p, lab__ecap);
  while (lab__ek[i] && lab__ek[i] != p) i = (i + 1) & (lab__ecap - 1);
  if (!lab__ek[i]) { lab__ek[i] = p; lab__en++; }
  lab__ev[i] = e;
}
// A page also lists what was written since it last ran its parts again.
static void lab_wrote(void *c) {${threads ? "\n  if (lab_on_pool) return;" : ""}
  lab__eset(c, ++lab_epoch);${page ? String.raw`
  for (int j = 0; j < lab_nwr; j++) if (lab_wr[j] == c) return;
  if (lab_nwr == lab_cwr) { lab_cwr = lab_cwr ? 2 * lab_cwr : 16; lab_wr = realloc(lab_wr, sizeof *lab_wr * (size_t)lab_cwr); }
  lab_wr[lab_nwr++] = c;` : ""}
}
`;

// A host with no screen (C199b): the page kept as a tree of nodes, printed
// as HTML the way the tests' fake document prints it (ters/test/
// fakedom.ts), and a main that does what its arguments say, printing the
// page after each: click:ID, keydown:ID:KEY, input:ID:TEXT (typed into the
// field, then "input"), frames:N:MS (N frames MS apart), left: (the app
// left, left:stopped and stopped there). ID is the first
// element whose id attribute it is.
// Each page printed ends with a record separator (\x1e) and a newline.
const HEADLESS_C = String.raw`
typedef struct tn { char *tag, *text, *value, **an, **av, **ev; int checked, na, nk, ne, *eh; struct tn **kids; } tn;
static char *t_dup(const char *s, size_t n) { char *r = malloc(n + 1); memcpy(r, s, n); r[n] = 0; return r; }
static void *t_element(void *c, const char *tag, size_t n) { (void)c; tn *e = calloc(1, sizeof *e); e->tag = t_dup(tag, n); e->value = t_dup("", 0); return e; }
static void *t_text(void *c, const char *s, size_t n) { (void)c; tn *e = calloc(1, sizeof *e); e->text = t_dup(s, n); return e; }
static void t_set_text(void *c, void *x, const char *s, size_t n) { (void)c; tn *e = x; free(e->text); e->text = t_dup(s, n); }
static int t_is(const char *a, const char *b, size_t n) { return strlen(a) == n && !memcmp(a, b, n); }
static void t_set_attribute(void *c, void *x, const char *k, size_t kn, const char *v, size_t vn) {
  (void)c; tn *e = x;
  if (t_is("value", k, kn)) { free(e->value); e->value = t_dup(v, vn); return; }
  if (t_is("checked", k, kn)) { e->checked = t_is("true", v, vn); return; }
  for (int j = 0; j < e->na; j++) if (t_is(e->an[j], k, kn)) { free(e->av[j]); e->av[j] = t_dup(v, vn); return; }
  e->an = realloc(e->an, sizeof *e->an * (size_t)(e->na + 1)); e->av = realloc(e->av, sizeof *e->av * (size_t)(e->na + 1));
  e->an[e->na] = t_dup(k, kn); e->av[e->na++] = t_dup(v, vn);
}
static void t_remove_attribute(void *c, void *x, const char *k, size_t kn) {
  (void)c; tn *e = x;
  for (int j = 0; j < e->na; j++) if (t_is(e->an[j], k, kn)) { free(e->an[j]); free(e->av[j]); for (int i = j + 1; i < e->na; i++) { e->an[i - 1] = e->an[i]; e->av[i - 1] = e->av[i]; } e->na--; return; }
}
static void t_append(void *c, void *p, void *k) { (void)c; tn *e = p; e->kids = realloc(e->kids, sizeof *e->kids * (size_t)(e->nk + 1)); e->kids[e->nk++] = k; }
static void t_clear(void *c, void *p) { (void)c; ((tn *)p)->nk = 0; }
static void t_listen(void *c, void *x, const char *ev, size_t n, int h) {
  (void)c; tn *e = x;
  e->ev = realloc(e->ev, sizeof *e->ev * (size_t)(e->ne + 1)); e->eh = realloc(e->eh, sizeof *e->eh * (size_t)(e->ne + 1));
  e->ev[e->ne] = t_dup(ev, n); e->eh[e->ne++] = h;
}
static void t_gone(void *c, void *x) {
  (void)c; tn *e = x;
  for (int j = 0; j < e->na; j++) { free(e->an[j]); free(e->av[j]); }
  for (int j = 0; j < e->ne; j++) free(e->ev[j]);
  free(e->an); free(e->av); free(e->ev); free(e->eh); free(e->kids); free(e->tag); free(e->text); free(e->value); free(e);
}
static void t_print(tn *e) {
  if (!e->tag) { fputs(e->text, stdout); return; }
  printf("<%s", e->tag);
  for (int j = 0; j < e->na; j++) printf(" %s=\"%s\"", e->an[j], e->av[j]);
  if (!strcmp(e->tag, "input")) printf(" value=\"%s\"%s", e->value, e->checked ? " checked" : "");
  putchar('>');
  for (int j = 0; j < e->nk; j++) t_print(e->kids[j]);
  printf("</%s>", e->tag);
}
static tn *t_find(tn *e, const char *id) {
  if (!e->tag) return 0;
  for (int j = 0; j < e->na; j++) if (!strcmp(e->an[j], "id") && !strcmp(e->av[j], id)) return e;
  for (int j = 0; j < e->nk; j++) { tn *r = t_find(e->kids[j], id); if (r) return r; }
  return 0;
}
// Every element that listens for frames gets one, s seconds after the
// last (a browser's frame event, html.ts everyFrame).
static void t_frame(tn *e, double s) {
  if (!e->tag) return;
  for (int j = 0; j < e->ne; j++) if (!strcmp(e->ev[j], "frame")) ters_page_event(e->eh[j], "", 0, "", 0, 0, 0, s);
  for (int j = 0; j < e->nk; j++) t_frame(e->kids[j], s);
}
static void t_frames(tn *root, double s) { t_frame(root, s); ters_page_frame(); }
static void t_fire(tn *e, const char *type, const char *key) {
  // A handler may draw this element again: what it listens to is copied
  // first.
  int ne = e->ne, *hs = malloc(sizeof *hs * (size_t)(ne + 1)), m = 0;
  for (int j = 0; j < ne; j++) if (!strcmp(e->ev[j], type)) hs[m++] = e->eh[j];
  char *value = t_dup(e->value, strlen(e->value));
  for (int j = 0; j < m; j++) ters_page_event(hs[j], value, strlen(value), key, strlen(key), 0, 0, 0);
  free(value); free(hs);
}
int main(int argc, char **argv) {
  static ters_host h = { 0, t_element, t_text, t_set_text, t_set_attribute, t_remove_attribute, t_append, t_clear, t_listen, t_gone };
  tn *root = ters_page_start(&h);
  if (!root) return 1;
  t_print(root); fputs("\x1e\n", stdout);
  for (int a = 1; a < argc; a++) {
    char *s = t_dup(argv[a], strlen(argv[a])), *id = strchr(s, ':'), *more;
    if (!id) return 2;
    *id++ = 0;
    if ((more = strchr(id, ':'))) *more++ = 0;
    if (!strcmp(s, "held")) {
      // held:ctrl+shift, the keys held from here on (C312); held: none.
      int m = 0;
      for (char *w = strtok(id, "+"); w; w = strtok(0, "+")) m |= !strcmp(w, "ctrl") ? 1 : !strcmp(w, "shift") ? 2 : !strcmp(w, "alt") ? 4 : !strcmp(w, "meta") ? 8 : 0;
      ters_page_held(m);
      free(s);
      continue;
    }
    if (!strcmp(s, "left")) {
      // left:, the app left (a phone's pause); left:stopped, and stopped
      // there with nothing more written, as a phone may stop it (L280d).
      ters_page_log_mark();
      if (!strcmp(id, "stopped")) { fflush(stdout); _Exit(0); }
      free(s);
      continue;
    }
    if (!strcmp(s, "frames")) {
      // frames:N:MS, N frames MS milliseconds apart, as the clock goes.
      int n = atoi(id);
      double ms = more ? atof(more) : 16;
      for (int k = 0; k < n; k++) { struct timespec ts = { 0, (long)(ms * 1e6) }; nanosleep(&ts, 0); t_frames(root, ms / 1000); }
      t_print(root); fputs("\x1e\n", stdout);
      free(s);
      continue;
    }
    tn *e = t_find(root, id);
    if (!e) { fprintf(stderr, "no element with id %s\n", id); return 2; }
    if (!strcmp(s, "input")) { free(e->value); e->value = t_dup(more ? more : "", more ? strlen(more) : 0); t_fire(e, "input", ""); }
    else t_fire(e, s, more ? more : "");
    t_print(root); fputs("\x1e\n", stdout);
    free(s);
  }
  fflush(stdout);
  return 0;
}
`;

// The functions that end by calling each other round in a circle, two or
// more, each with its group's. One whose call isn't only that (a closure's
// code, a value worked out once, one that can stop and go on) is in none.
function lastCallGroups(funcs: SFunc[]): Map<number, number[]> {
  const closed = new Set(funcs.flatMap((f) => walk(f.body).flatMap((e) => (e.k === "closure" ? [e.fn, ...(e.d !== undefined ? [e.d] : [])] : []))));
  const may = (i: number) => { const f = funcs[i]; return !closed.has(i) && !f.inner && !f.value && !f.budgeted && !f.multi && !f.piece && f.bail === undefined; };
  const to = funcs.map((f, i) => (may(i) ? [...new Set(walk(f.body).flatMap((e) => (e.k === "call" && e.tail && !e.cps && e.fn !== i && may(e.fn) ? [e.fn] : [])))] : []));
  const reach = (i: number): Set<number> => { const seen = new Set<number>(), todo = [...to[i]]; while (todo.length) { const j = todo.pop()!; if (!seen.has(j)) { seen.add(j); todo.push(...to[j]); } } return seen; };
  const out = new Map<number, number[]>(), from = new Map<number, Set<number>>();
  to.forEach((js, i) => { if (js.length) from.set(i, reach(i)); });
  for (const [i, r] of from) if (!out.has(i) && r.has(i)) { const g = [...r].filter((j) => from.get(j)?.has(i)).sort((a, b) => a - b); if (g.length > 1) for (const j of g) out.set(j, g); }
  return out;
}

// `page` (C199b, NATIVE-APPS.md): main gives Html, mounted on a view host
// (`ters_page_start`, `ters_page_event`) instead of run as a program;
// "headless" adds HEADLESS_C's host and main; "ui" adds c-layout.ts's
// style and layout over a ters_ui (C199d), and "ui-headless" a ui that
// prints where each box went.
export function emitC(lowered: CoreIR, opts: { harness?: boolean; main?: string; math?: "platform" | "fdlibm"; hosts?: { ops: HostOps; c?: string }; page?: "api" | "headless" | "ui" | "ui-headless"; counted?: boolean } = {}): CProgram {
  // The function types whose closures carry a derivative's maker (I245).
  const derived = lowered.derived ?? new Map<string, FType>();
  const LIBRARY = opts.math === "fdlibm" ? FDLIBM : PLATFORM;
  const { shapes } = lowered;
  // A value that can't be had (a search's k given no answer) is the
  // expression it's in failing, when nothing before it in that
  // expression does anything: C has no value of every type to stand in.
  const pure = (e: SExpr) => !walk(e).some((x) => ["call", "apply", "rt", "world", "set", "abort"].includes(x.k));
  const settle = (e: SExpr): SExpr => {
    const m = mapKids(e, settle);
    const strict = m.k === "if" ? [m.cond] : m.k === "let" ? [m.value] : m.k === "case" ? [m.scrut] : m.k === "set" ? [m.rec, m.value]
      : ["op", "call", "make", "new", "rt", "world", "get", "field", "tag", "closure", "apply"].includes(m.k) ? kids(m) : [];
    const j = strict.findIndex((x) => x.k === "fail" || x.k === "abort");
    return j >= 0 && strict.slice(0, j).every(pure) ? strict[j] : m;
  };
  const funcs = lowered.funcs.map((f) => ({ ...f, locals: [...f.locals], body: settle(f.body) }));
  // Functions that end by calling each other round in a circle, by the group
  // each is in (I3000), written as one C function: a last call sets the
  // inputs and goes to the one called. C's compiler makes such a call a jump
  // itself only where the one called takes no more on the stack than its
  // caller was given, and nothing it is given moves there. The others call
  // each by its own name. Where one may have no answer, all are said to, so
  // none looks at a status after its last call: it hands it on.
  const groups = lastCallGroups(funcs);
  for (const g of new Set(groups.values())) if (g.some((i) => funcs[i].partial)) for (const i of g) funcs[i].partial = true;
  // Formulas kept by the cells they read (C300), on a page and in a
  // command program that has a formula (I407): its cells' reads noted and
  // their writes counted (readsC). Without it a read of a formula ran it
  // again, its own reads of formulas too, exponential in a graph's depth.
  const keeps = !!opts.page || funcs.some((f) => f.name === "formula.kept");
  // A file's Bytes kept as the bytes they are (C350, c-rt.ts world.rawBytes):
  // a Bytes's list read through lab__bytes_list, and `array of` its items
  // (the library's `byte array of bytes`) a byte a slot straight from them.
  const rawBytes = lowered.records.some((r) => r.key === BYTES_T) && funcs.some((f) => walk(f.body).some((e) => e.k === "world" && (e.op === "readBytes" || e.op === "askForFile" || e.op === "bakedBytes")));
  // The functions that give a Bytes's items: one Bytes in, its list out.
  const byteItems = new Set(rawBytes ? funcs.flatMap((f, i) => { const g = f.body.k === "let" && f.body.body.k === "local" && f.body.body.i === f.body.i ? f.body.value : f.body; return f.params.length === 1 && g.k === "get" && g.t.key === BYTES_T && g.i === 0 && g.rec.k === "local" && g.rec.i === 0 ? [i] : []; }) : []);
  // `array of` those items (the library's `byte array of bytes`): a byte a
  // slot straight from the bytes (array.ofBytes), no list made to be
  // copied in and freed.
  const bytesOf = (v: SExpr) => (v.k === "call" && byteItems.has(v.fn) && v.args.length === 1 ? v.args[0] : v.k === "get" && v.t.key === BYTES_T && v.i === 0 ? v.rec : null);
  const ofItems = (e: SExpr): SExpr => {
    const m = e.k === "rt" && e.args.length === 1 ? /^array\.of\.a(\d+)$/.exec(e.fn) : null, b = m && lowered.arrays[Number(m[1])].item === "int" ? bytesOf((e as SExpr & { k: "rt" }).args[0]) : null;
    if (m && b) return { ...(e as SExpr & { k: "rt" }), fn: `array.ofBytes.a${m[1]}`, args: [ofItems(b)] };
    return mapKids(e, ofItems);
  };
  if (byteItems.size) for (const f of funcs) f.body = ofItems(f.body);
  if (!envSet("TERS_NO_ROUND_TRIPS")) roundTrips({ funcs, arrays: lowered.arrays });
  writtenArrays({ funcs });
  copiedArrays({ funcs, arrays: lowered.arrays });
  for (const f of funcs) f.body = comparedPieces(f.body);
  // The Int-in-32-bits helpers the code calls (INT32_C).
  const int32Used = new Set<Op>();
  let i64Used = false; let i64vUsed = false; let i64RangeUsed = false;
  // A Map's or a Set's size where it's read (I2036): said to be small, so the C
  // compiler leaves out the tests for a big Int in what is worked out from
  // it, the balance checks at every node of a put or a removal.
  // Freeing or sharing a node passes its size over: nothing counts it.
  const isSize = (t: DType, c: number, i: number) => TREE_SIZES.get(t.cases[c].variant) === i && t.cases[c].fields[i].t === "int";
  const sized = (t: DType, c: number, i: number, at: string) => (isSize(t, c, i) ? `lab__small_size(${at})` : at);
  // And the names this file's own runtime parts define (I214).
  const used = new Set<string>([...C_RUNTIME, "iadd", "isub", "imul", "ineg", "iabs", "new", "free", "unused", "block", "block_end", "dup", "dec", "drop", "fields", "oom", "live", "st", "reason", "fuel", "mod", "in", "out", "bits", "run", "code", "argc", "argv", "hex", "hexd", "word", "token", ...reservedNames(), ...lowered.arrays.flatMap((_, i) => ["empty", "of", "ofBytes", "range", "rangeF", "getb", "atb", "has", "peek", "items", "length", "lengthb", "at", "push", "first", "rest", "pushFront", "get", "replaceAt"].map((op) => `array_${op}_a${i}`)), ...lowered.tables.flatMap((t, i) => [...["empty", "put", "remove", "has", "size", "at", "atb"].map((op) => `table_${op}_t${i}`), ...t.entries.map((_, j) => `table_entries_t${i}_e${j}`), `Table_t${i}`, `Store_t${i}`, ...["find", "change", "grow", "hash", "eq", "cmp", "sort", "isort", "made", "store", "reroot", "room", "gone"].map((h) => `_${h}_t${i}`), ...t.entries.flatMap((_, j) => lowered.arrays.map((_, k) => `_keys_t${i}_e${j}_a${k}`))])]);
  // A type's name is printed bare, so it must not be one of C's either.
  const ident = (hint: string, bare = false) => {
    let base = hint.normalize("NFKD").replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "f";
    if (C_OWN_PREFIXES.some(([p, any]) => base.startsWith(p) && (any || /^[0-9]/.test(base.slice(p.length))))) base = `d_${base}`;
    let n = base;
    for (let i = 2; used.has(n) || (bare && C_TAKEN.has(n)); i++) n = `${base}_${i}`;
    used.add(n);
    return n;
  };

  // What can be printed: the kinds above, on Float64s, Bools, records,
  // data and functions, calling only what can be printed.
  const refused = new Map<number, string>();
  const why = (t: LType): string | null =>
    t === "f64" || t === "i32" || t === "int32" || t === "i64" || t === "int" || t === "text" || t === "host" ? null
    : isRecord(t) ? t.fields.map((x) => why(x.t)).find(Boolean) ?? null
    : isData(t) ? null
    : isArray(t) ? why(t.item)
    : isTable(t) ? why(t.value)
    : [...(t as FType).params, (t as FType).result].map(why).find(Boolean) ?? null;
  // A program's own operation that nothing in it handles (FOREIGN.md,
  // L69b1): answered by hosts/c.c's host_<its id>, its values crossing
  // as C's own (an Int as int64_t, a Float64 as double, a Text as a
  // C string, a Bool as int), checked on the way back as the evaluator's
  // border checks hosts/js.js's. One that isn't there is a refusal that
  // names the operation.
  const hostOf = (fn: string) => { const [, e, op] = fn.split(":"); return opts.hosts?.ops[`${e}:${op}`]; };
  const hostWhy = (fn: string): string | null => {
    const h = hostOf(fn);
    if (!h) return null;
    const bad = [...h.ins.filter((x) => x.k !== "unit"), h.out].find((x) => !HOST_C[x.k]) ?? h.ins.find((x) => x.k === "unit");
    if (bad) return `${h.name} takes or gives ${bad.k === "list" ? "a list" : bad.k === "record" ? "a record" : "a value"}, which doesn't cross to a C host yet`;
    if (lowered.int32 && [...h.ins, h.out].some((x) => x.k === "int")) return `${h.name} takes or gives an Int, which a C host gets as int64_t, not in 32 bits`;
    if (!opts.hosts?.c) return `${h.name} is answered by the host, and the program has no hosts/c.c`;
    if (!new RegExp(`\\b${hostName(h.op)}\\s*\\(`).test(opts.hosts.c)) return `hosts/c.c has no answer for ${h.name} (${h.op}): no ${hostName(h.op)}`;
    return null;
  };
  // The page's draws' sites (G29f1); one C can't pack yet is refused.
  const drawn = lowered.drawSites?.length ? gpuDraws(lowered) : { sites: {} as Record<number, DrawSite>, refused: new Map<number, string>() };
  const drawWhy = (fn: string): string | null => {
    const m = /^frame\.draw:(\d+)$/.exec(fn);
    if (!m) return null;
    const site = drawn.sites[Number(m[1])];
    return !site ? `its draw isn't drawn on the GPU: ${drawn.refused.get(Number(m[1])) ?? "no site"}` : site.textures?.length || site.lists?.length ? "its draw samples a texture or reads a captured Array, which C doesn't pack yet" : null;
  };
  funcs.forEach((f, i) => {
    const t = [...f.locals, f.result].map(why).find(Boolean);
    if (t) return refused.set(i, t);
    const dk = walk(f.body).find((e) => e.k === "rt" && !!drawWhy(e.fn));
    if (dk && dk.k === "rt") return refused.set(i, drawWhy(dk.fn)!);
    const k = walk(f.body).find((e) => !PRINTED.has(e.k) || (e.k === "rt" && e.fn !== "derived" && (isPerform(e.fn) ? !!hostWhy(e.fn) : !isStack(e.fn) && !isPark(e.fn) && !isPar(e.fn) && !isSplit(e.fn) && !RT_C.has(e.fn) && !/^frame\.draw:\d+$/.test(e.fn) && !ARRAY_FN.test(e.fn) && !TABLE_FN.test(e.fn) && !I64_FN.test(e.fn))) || (e.k === "world" && !RT_C.has(`world.${e.op}`)));
    if (k) refused.set(i, k.k === "rt" ? hostWhy(k.fn) ?? `${k.fn} isn't in C's runtime` : k.k === "world" ? `the world's ${k.op} isn't in C's runtime` : `${k.k} isn't printed as C`);
  });
  const callees = (e: SExpr) => walk(e).flatMap((x) => (x.k === "call" ? [x.fn] : x.k === "closure" ? [x.fn, ...(x.d !== undefined ? [x.d] : [])] : []));
  for (let changed = true; changed;) {
    changed = false;
    funcs.forEach((f, i) => {
      if (refused.has(i)) return;
      const c = callees(f.body).find((g) => refused.has(g));
      if (c !== undefined) { refused.set(i, `it calls ${funcs[c].name}, which isn't in C yet`); changed = true; }
    });
  }
  const kept = funcs.map((_, i) => i).filter((i) => !refused.has(i));
  // Maps on threads (L101): a definition's value is then worked out at
  // each use, as no thread may keep it for the others.
  const threads = kept.some((i) => walk(funcs[i].body).some((e) => e.k === "rt" && isPar(e.fn)));
  // A definition's value worked out once (C173b), as WebAssembly and the
  // core IR's JavaScript keep it: what a function of no inputs gives (a
  // record, data or a text) is held in a static of its own from its first
  // call, each call after given one more count of it. The test harness
  // lets go of them after each call, so its count of cells left is still 0.
  // An array too (C30): the static's count makes replace at copy it, as
  // it does any array another holds.
  // With threads, a value that is a cell holding no table, box or
  // function is worked out once too, by whichever thread first asks, and
  // kept for good, never counted (lab_forever), so the threads share it
  // with no count to fight over: pond's `offsets` and `directions`, made
  // afresh at every fish's every smell (round 13 P3). Not in the test
  // harness, which counts every cell back to 0.
  const plain = (t: LType, seen = new Set<string>()): boolean => {
    if (typeof t === "string") return true;
    if (isTable(t) || isFn(t) || (isRecord(t) && t.mutable)) return false;
    if (seen.has(t.key)) return true;
    seen.add(t.key);
    return isArray(t) ? plain(t.item, seen) : isData(t) ? t.cases.every((c) => c.fields.every((x) => plain(x.t, seen))) : isRecord(t) ? t.fields.every((x) => plain(x.t, seen)) : false;
  };
  const forever = threads && !opts.harness;
  const once = new Set(kept.filter((i) => { const f = funcs[i]; return (!threads || (forever && f.result !== "text" && !isRecord(f.result) && plain(f.result))) && f.value && !f.params.length && !f.partial && !f.spends && (f.result === "text" || isRecord(f.result) || isData(f.result) || isArray(f.result)); }));

  // Types: every record, data type and function type the kept functions
  // mention, and the shapes of their closures.
  const records = new Map<string, RType>(), data = new Map<string, DType>(), fns = new Map<string, FType>(), arrays = new Map<string, AType>(), tables = new Map<string, TType>();
  const collect = (t: LType) => {
    if (isTable(t) && !tables.has(t.key)) { tables.set(t.key, t); collect(t.keyT); collect(t.value); t.entries.forEach(collect); }
    if (isArray(t) && !arrays.has(t.key)) { arrays.set(t.key, t); collect(t.item); if (t.list) collect(t.list); }
    if (isRecord(t) && !records.has(t.key)) { records.set(t.key, t); t.fields.forEach((x) => collect(x.t)); }
    if (isData(t) && !data.has(t.key)) { data.set(t.key, t); t.cases.forEach((c) => c.fields.forEach((x) => collect(x.t))); }
    if (isFn(t) && !fns.has(t.key)) { fns.set(t.key, t); [...t.params, t.result].forEach(collect); }
  };
  const shaped = new Set<number>();
  for (const i of kept) {
    [...funcs[i].params, ...funcs[i].locals, funcs[i].result].forEach(collect);
    walk(funcs[i].body).forEach((e) => {
      if ("t" in e && typeof e.t === "object") collect(e.t as LType);
      if (e.k === "closure" || e.k === "cap") shaped.add(e.shape);
      const a = e.k === "rt" ? ARRAY_FN.exec(e.fn) : null;
      if (a) collect(lowered.arrays[Number(a[2])]);
      const tb = e.k === "rt" ? TABLE_FN.exec(e.fn) : null;
      if (tb) collect(lowered.tables[Number(tb[2])]);
      // A runtime function that makes or takes a list of texts (split,
      // join all): its list type, though no function here names it.
      if (e.k === "rt" && isPar(e.fn)) collect(e.host!.t);
      if (e.k === "rt" && e.fn !== "derived" && !/^frame\.draw:\d+$/.test(e.fn) && !a && !tb && !isPerform(e.fn) && !isStack(e.fn) && !isPark(e.fn) && !isPar(e.fn) && !isSplit(e.fn)) {
        const r = runtime(e.fn);
        if (r.result === "list" || r.params.some(([, t]) => t === "list")) { const d = lowered.data.find((x) => x.key === (r.list ?? LIST_TEXT)); if (d) collect(d); }
      }
    });
  }
  shaped.forEach((s) => { collect(shapes[s].t); shapes[s].caps.forEach(collect); });
  const boxes = [...records.values()].filter((r) => r.mutable);
  const sname = new Map([...records.values()].map((r) => [r.key, ident(r.name, true)]));
  const dname = new Map([...data.values()].map((d) => [d.key, ident(d.name, true)]));
  const fname = new Map([...fns.keys()].map((k) => [k, ident("Fn")]));
  const shapeName = new Map([...shaped].map((s) => [s, ident(`Closure`)]));
  // Cell types, numbered: data types, boxes, closures' shapes.
  const tnum = new Map<string, number>();
  [...data.keys(), ...boxes.map((b) => b.key), ...[...shaped].map((s) => `shape ${s}`), ...[...arrays.keys()].map((k) => `buf ${k}`), ...[...tables.keys()].map((k) => `table ${k}`)].forEach((k, j) => tnum.set(k, j));
  const aname = new Map([...arrays.keys()].map((k) => [k, { view: ident("Array"), buf: ident("Buffer") }]));
  const cname = (t: DType, c: number) => `${dname.get(t.key)}_${t.cases[c].name.replace(/[^A-Za-z0-9_]/g, "_")}`;
  const names = new Map(kept.map((i) => [i, `lab_${ident(funcs[i].name)}`]));

  // Cells of the same fields are one size, so one can take the other's place.
  const layout = (fs: { t: LType }[]) => fs.map((x) => ty(x.t)).join(", ");
  const ty = (t: LType): string => (t === "f64" ? "double" : t === "i32" || t === "int32" ? "int32_t" : t === "i64" ? "int64_t" : t === "int" ? "lab_int" : isRecord(t) && !t.mutable ? sname.get(t.key)! : isArray(t) ? aname.get(t.key)!.view : "lab_cell *");
  // A value held as a struct with counts in it: a record's fields, or an
  // array's view (C327c: its buffer, start and length, the buffer counted).
  const sn = (t: LType) => (isArray(t) ? aname.get(t.key)!.view : sname.get((t as RType).key)!);
  // Whether a value of t is a cell, or holds counts (an Int may be a cell).
  const cell = (t: LType) => t === "text" || t === "host" || isData(t) || isFn(t) || isTable(t) || (isRecord(t) && !!t.mutable);
  const counted = (t: LType): boolean => cell(t) || t === "int" || isArray(t) || (isRecord(t) && t.fields.some((x) => counted(x.t)));
  // A fold's stack (scalar.ts framesOf, C327d): the values its loop down
  // passed, which only that loop and its loop up see, each using it once.
  // One growable stack a run, not a cell a value (ALLOCATIONS-2026-11-24.md:
  // every fold frame is freed in its frame, 11% to 16% of the cells most
  // benchmarks make): pushed on the way down, popped on the way up, its
  // tag 1 while it holds any. Not where a function giving several answers
  // takes it, whose later answers go on from the same stack again (as
  // core-js.ts's stacks).
  const noStacks = typeof process !== "undefined" && !!process.env.NO_FOLD_STACKS;
  const several = new Set<string>();
  const framesIn = (e: SExpr) => { const t = (e as { t?: LType }).t; if (t && isData(t) && t.inner && t.key.endsWith(".frames")) several.add(t.key); kids(e).forEach(framesIn); };
  for (const g of funcs) if (g.multi) framesIn(g.body);
  const stackOf = (t: LType): boolean => isData(t) && !!t.inner && t.key.endsWith(".frames") && t.cases.length === 2 && !t.cases[0].fields.length && t.cases[1].fields.length === 2 && t.cases[1].fields[1].t === t && cell(t.cases[1].fields[0].t) && !several.has(t.key) && !noStacks;
  const dup = (t: LType, x: string) => (cell(t) ? `lab_dup(${x})` : t === "int" ? `lab_int_dup(${x})` : (isRecord(t) || isArray(t)) && counted(t) ? `${sn(t)}_dup(${x})` : x);
  // A local that may hold its value without a count (an item read lent,
  // C265), with the flag set when it holds a count after all.
  const flagged = new Map<string, string>();
  const drop = (t: LType, x: string) => {
    const s = cell(t) ? `lab_drop(${x});` : t === "int" ? `lab_int_drop(${x});` : `${sn(t)}_drop(${x});`;
    const fl = flagged.get(x);
    return fl ? `if (${fl}) ${s}` : s;
  };
  const dec = (t: LType, x: string) => (cell(t) ? `lab_dec(${x});` : t === "int" ? `lab_int_dec(${x});` : `${sn(t)}_dec(${x});`);
  // The same, marking what it reaches shared (L101, SHARE_C).
  // A number or a flag holds no counts: nothing to mark (a map of an
  // array of Float64s, queens' columns).
  const share = (t: LType, x: string) => (!counted(t) ? "" : cell(t) ? `lab_share(${x});` : t === "int" ? `lab_int_share(${x});` : `${sn(t)}_share(${x});`);
  // And a count taken of what a frozen map shares, from its answers (C266).
  const hold = (t: LType, x: string) => (!counted(t) ? "" : cell(t) ? `lab__hold(${x});` : t === "int" ? `lab__int_hold(${x});` : `${sn(t)}__hold(${x});`);
  // The type of a runtime function's answer.
  const rtType = (fn: string): LType => {
    const col = COL_FN.exec(fn);
    if (col) {
      const t = lowered.arrays[Number(col[4])];
      return col[1] === "length" ? rtType(`array.length.a${col[4]}`) : col[2] !== undefined ? (t.item as RType).fields[Number(col[2])].t : t;
    }
    if (/^frame\.draw:\d+$/.test(fn)) return "host";
    const r = runtime(fn), a = ARRAY_FN.exec(fn), tb = TABLE_FN.exec(fn);
    if (tb) {
      const t = lowered.tables[Number(tb[2])];
      return r.result === "table" ? t : r.result === "value" ? t.value : r.result === "list" ? t.entries[Number(tb[3])] : r.result as LType;
    }
    if (a) {
      const t = lowered.arrays[Number(a[2])];
      return r.result === "array" ? t : r.result === "item" ? t.item : r.result === "list" ? t.list! : r.result as LType;
    }
    if (r.result !== "list") return r.result as LType;
    const d = data.get(r.list ?? LIST_TEXT);
    if (!d) throw new Error(`${fn}'s list type isn't one the program has`);
    return d;
  };
  // The names a runtime function that makes or reads a list needs.
  const listNames = (fn: string): ListNames => {
    // File info's (C310): its struct, its Instant's, File kind's cells.
    if (fn === "world.fileInfo") {
      const info = records.get(FILE_INFO_T)!, kind = data.get(FILE_KIND_T)!, at = info.fields[2].t;
      if (ty(info.fields[0].t) !== "lab_cell *" || !isRecord(at) || (info.fields[1].t !== "int" && info.fields[1].t !== "i64")) throw new Error(`File info's fields aren't as file info makes them: ${info.fields.map((x) => ty(x.t)).join(", ")}`);
      return { cons: "", nil: "", type: 0, tag: 0, head: 0, info: { record: sname.get(FILE_INFO_T)!, instant: sname.get(at.key)!, kinds: kind.cases.map((_, i) => cname(kind, i)), size: info.fields[1].t } };
    }
    // A Locale's struct (C315).
    if (fn === "world.myLocale") return { cons: "", nil: "", type: 0, tag: 0, head: 0, record: sname.get(LOCALE_T)! };
    const bytes = fn === "world.keptBytes" || fn === "world.keptAddBytes" || fn === "world.readBytes" || fn === "world.writeBytes" || fn === "world.putBytes" || fn === "world.offerFile" || fn === "world.askForFile" || fn === "world.rawBytes" || fn.startsWith("world.baked");
    const d = data.get(fn === "world.readLine" || fn === "world.keptLine" || fn === "world.environmentVariable" ? OPTION_TEXT : fn === "world.keptOpen" ? OPTION_INT : bytes ? LIST_INT : fn.startsWith("world.") ? LIST_TEXT : runtime(fn).list ?? LIST_TEXT)!;
    if (bytes) {
      const tag = d.cases.findIndex((c) => c.fields.length > 0);
      // A bake's (G16c): Optional Bytes's cells too.
      const o = fn === "world.bakedBytes" ? data.get(OPTION_BYTES) : undefined, some = o ? o.cases.findIndex((c) => c.fields.length > 0) : -1;
      if (fn === "world.bakedBytes" && !o) throw new Error("baked bytes's Optional Bytes isn't a type the program has");
      const opt = o ? { some: cname(o, some), none: cname(o, 1 - some), type: tnum.get(o.key)!, tag: some, head: 0 } : undefined;
      return { cons: cname(d, tag), nil: cname(d, 1 - tag), type: tnum.get(d.key)!, tag, head: d.cases[tag].fields.findIndex((x) => x.t !== d), record: sname.get(BYTES_T), raw: rawBytes, ...(opt ? { opt } : {}) };
    }
    const tag = d.cases.findIndex((c) => c.fields.length > 0);
    return { cons: cname(d, tag), nil: cname(d, 1 - tag), type: tnum.get(d.key)!, tag, head: d.cases[tag].fields.findIndex((x) => x.t !== d) };
  };
  // Text and big Int constants, as static cells that are never counted;
  // and the runtime functions called.
  const statics = new Map<string, { name: string; decl: string }>(), rts = new Set<string>(), arrayFns = new Set<string>();
  // The functions whose two calls of themselves go on the threads (C61e3).
  const boths = new Set<number>();
  // In-place maps over slots on the threads (C201, par-columns.ts): the
  // run function's index, and its array's view.
  const ranges = new Map<number, string>();
  // The folds counting into a Map run in runs on the threads (C42h).
  const chunked = new Map<number, number | null>();
  // `array of` a table's keys (C58j): [table, entries list, array] each.
  const keyArrays: [number, number, number][] = [];
  // Each map on threads, by its array types and function type (parC).
  // A keep (C202) is a map whose function's answers say which items stay.
  // all pass and any pass (C202b), whose answer is the first deciding test's;
  // first where (C202c), an array of the item that first passes, or empty.
  // A fold of an array adding its items' Ints, or keeping the largest or
  // smallest (C202d: add, max, min), from the empty list's Int.
  type ParJob = "map" | "keep" | "all" | "any" | "first" | "add" | "max" | "min" | "with";
  const pars = new Map<string, { n: number; ta: AType; tf: FType; to: AType; job: ParJob; tj?: FType }>();
  // tj: a record fold's (C42d) function putting two of them together.
  const parSite = (ta: AType, tf: FType, to: AType, job: ParJob = "map", tj?: FType): number => {
    const k = `${ta.key} ${tf.key} ${to.key} ${job}`;
    if (!pars.has(k)) pars.set(k, { n: pars.size, ta, tf, to, job, tj });
    if (folds(job) && job !== "with") rts.add(job === "add" ? "int.add" : "int.less");
    arrayFns.add(`array.length.a${ta.index}`).add(`array.empty.a${to.index}`);
    return pars.get(k)!.n;
  };
  // A count of a search split by its first choice (C203), by its closure's
  // type, and each list type a choice splits.
  const countPars = new Map<string, { n: number; tf: FType; how: SearchHow }>();
  // One per function type and kind of search: a first and a count of the
  // same type are different loops (I826).
  const countSite = (tf: FType, how: SearchHow): number => {
    const key = `${tf.key} ${how}`;
    if (!countPars.has(key)) countPars.set(key, { n: countPars.size, tf, how });
    if (how === "count") rts.add("int.add");
    // Its runs set the split (lab__split) whether or not a choice in the
    // body reads it (a search lowered by passing has none, 4c2).
    splits = true;
    return countPars.get(key)!.n;
  };
  const splitLists = new Map<string, { n: number; t: DType }>();
  let splits = false;
  const togethers = new Map<string, { n: number; ti: DType; to: DType }>();
  const togetherSite = (ti: DType, to: DType): number => {
    const k = `${ti.key} ${to.key}`;
    if (!togethers.has(k)) togethers.set(k, { n: togethers.size, ti, to });
    return togethers.get(k)!.n;
  };
  // The host's operations called (L69b1), each a wrapper lab_host_<n>.
  const hostsUsed = new Map<string, number>(), hostTypes = new Map<string, LType>();
  // The effects a program handles itself on the handler stack, numbered.
  const effectNums = new Map<string, number>();
  const textLit = (v: string) => {
    const k = `t ${v}`;
    if (!statics.has(k)) {
      const name = `lab_s${statics.size}`, b = [...new TextEncoder().encode(v)], chars = [...v].length;
      // A long one of characters wider than a byte has room for lab__spot.
      const spot = b.length >= 64 && b.length !== chars;
      statics.set(k, { name, decl: `static struct { lab_cell h; uint32_t n, chars; uint8_t *p; lab_cell *base; ${spot ? "uint64_t spot; " : ""}uint8_t b[${b.length || 1}]; } ${name} = { { 0, LAB_TEXT_T, 0 }, ${b.length}, ${chars}, ${name}.b, 0, ${spot ? "0, " : ""}{ ${b.join(", ") || "0"} } };` });
    }
    return `((lab_cell *)&${statics.get(k)!.name})`;
  };
  const intLit = (v: bigint) => {
    if (v >= -(1n << 62n) && v < 1n << 62n) return `LAB_SMALL(INT64_C(${v}))`;
    const k = `i ${v}`;
    if (!statics.has(k)) {
      const name = `lab_b${statics.size}`, ds: string[] = [];
      for (let m = v < 0n ? -v : v; m > 0n; m >>= 32n) ds.push(`${m & 0xffffffffn}u`);
      statics.set(k, { name, decl: `static struct { lab_cell h; int32_t neg; uint32_t n; uint32_t d[${ds.length}]; } ${name} = { { 0, LAB_INT_T, 0 }, ${v < 0n ? 1 : 0}, ${ds.length}, { ${ds.join(", ")} } };` });
    }
    return `((lab_int)(intptr_t)&${statics.get(k)!.name})`;
  };
  // A value whose every part is written out, as C can lay it down before the
  // run (I2019): its text there, or null. Its cells are counted 0, as a
  // text's are: never freed, never changed in place, and made once, where
  // each call made them again (typeset's `is vowel`: a list of six letters).
  const laidOut = (e: SExpr): string | null => {
    const all = (xs: SExpr[]) => { const r = xs.map(laidOut); return r.some((x) => x === null) ? null : (r as string[]); };
    switch (e.k) {
      case "text": return textLit(e.v);
      case "int": return !lowered.int32 && e.v >= -(1n << 62n) && e.v < 1n << 62n ? intLit(e.v) : null;
      case "num": return Number.isFinite(e.v) ? num(e.v) : null;
      case "bool": return e.v ? "1" : "0";
      case "make": { const xs = e.t.mutable || isFloat32(e.t) || !e.args.length ? null : all(e.args); return xs && `{ ${xs.join(", ")} }`; }
      case "new": {
        if (stackOf(e.t)) return null;
        if (!e.t.cases[e.c].fields.length) return `(&${cname(e.t, e.c)})`;
        const xs = all(e.args);
        return xs && laidCell(e.t, e.c, xs);
      }
      case "list": {
        const xs = stackOf(e.t) || !e.items.length ? null : all(e.items), c = e.t.cases[e.c];
        return xs && xs.reduceRight((rest, x) => laidCell(e.t, e.c, c.fields.map((y) => (y.t === e.t ? rest : x))), `(&${cname(e.t, e.t.cases.findIndex((x) => !x.fields.length))})`);
      }
      // An array of a written list: a buffer with no free room, so a push
      // copies it.
      case "rt": {
        const m = /^array\.ofItems\.a(\d+)$/.exec(e.fn), a = m && lowered.arrays[Number(m[1])];
        const xs = !a || !e.args.length ? null : all(e.args);
        if (!a || !xs) return null;
        const n = xs.length, k = `a ${a.key} ${xs.join(", ")}`, item = a.item;
        if (!statics.has(k)) {
          const name = `lab_c${statics.size}`;
          // Whether its buffer is kept as columns (colsOf) is known once
          // every function is printed, so it's written then: a column of
          // each field, one after the other, as colAt reads them.
          statics.set(k, { name, get decl() {
            const cols = colsOf.has(a.key) && isRecord(item) ? item.fields.map((x, f) => ({ t: ty(x.t), xs: e.args.map((y) => laidOut((y as SExpr & { k: "make" }).args[f])!) })) : [{ t: ty(item), xs }];
            return `static struct { lab_cell h; uint32_t lo, hi, cap;${item === "int" ? " uint8_t bytes;" : ""} ${cols.map((x, f) => `${x.t} it${f}[${n}];`).join(" ")} } ${name} = { { 0, ${tnum.get(`buf ${a.key}`)}, 0 }, 0, ${n}, ${n},${item === "int" ? " 0," : ""} ${cols.map((x) => `{ ${x.xs.join(", ")} }`).join(", ")} };`;
          } });
        }
        return `{ (lab_cell *)&${statics.get(k)!.name}, 0, ${n} }`;
      }
      default: return null;
    }
  };
  const laidCell = (t: DType, c: number, xs: string[]): string => {
    const n = cname(t, c), k = `c ${n} ${xs.join(", ")}`;
    if (!statics.has(k)) { const name = `lab_c${statics.size}`; statics.set(k, { name, decl: `static ${n} ${name} = { { 0, ${tnum.get(t.key)}, ${c} }, ${xs.join(", ")} };` }); }
    return `((lab_cell *)&${statics.get(k)!.name})`;
  };
  // Whether t holds an Int or a Text.
  const mentions = (t: LType, seen = new Set<string>()): boolean => {
    if (t === "int" || t === "text") return true;
    if (typeof t !== "object" || seen.has(t.key)) return false;
    seen.add(t.key);
    return isRecord(t) ? t.fields.some((x) => mentions(x.t, seen)) : isArray(t) ? mentions(t.item, seen) : isData(t) ? t.cases.some((c) => c.fields.some((x) => mentions(x.t, seen))) : [...(t as FType).params, (t as FType).result].some((x) => mentions(x, seen));
  };

  // Every function the program has is static (C253): nothing outside this
  // file calls one (a page's host calls the ters_page_ ones, main is
  // main), so cc puts one called from one place where it is called and
  // drops what nothing calls.
  // A small lending one calling nothing of the program's is put where it's
  // called (C317): swarm-pool's `holds`, a pool lookup's check, is a few
  // reads, which cc at -O2 left a call saving and restoring six registers.
  const leaf = new Map<number, boolean>();
  // A call of a small one on literals only counts too (C338): mnist's `at`
  // on Duals, a read with 0 made a Dual when out of range, was a call a
  // read. Any call of a small one was more: flock's `fits` put where it's
  // called ran 5% slower. A function that is nothing but such a call, on
  // its own inputs and literals, is put in place too (I1614): it costs no
  // more there than the call to it did. Satchel's `at`, `byte at(d, i, 0)`,
  // was a call for each byte compared.
  const literal = (e: SExpr): boolean => e.k === "num" || e.k === "int" || (e.k === "rt" && e.fn === "i64.lit");
  const handed = (e: SExpr): boolean => literal(e) || e.k === "local";
  const small = (i: number): boolean => {
    if (leaf.has(i)) return leaf.get(i)!;
    leaf.set(i, false);
    const es = walk(funcs[i].body);
    const r = es.length <= SMALL_LEAF && es.every((e) => e.k !== "apply" && (e.k !== "call" || (e.fn !== i && e.args.every(e === funcs[i].body ? handed : literal) && !funcs[e.fn].apart && small(e.fn))));
    leaf.set(i, r);
    return r;
  };
  // The inputs a group's function takes: every type as often as the one of
  // the group that takes most of it. `at`: where each input of a function is
  // among them; `nth`: its place in the group.
  const slotsOf = new Map<number, { at: number[]; nth: number; types: LType[]; name: string; labels: { n: number }; text: string[]; left: { n: number } }>();
  for (const g of new Set(groups.values())) {
    const types: LType[] = [], named: string[] = [], labels = { n: 0 }, left = { n: g.length }, text: string[] = [], name = `lab_calls_${g[0]}`;
    for (const [nth, i] of g.entries()) {
      const taken = new Set<number>();
      const at = funcs[i].params.map((t) => { let j = named.findIndex((n, k) => n === ty(t) && !taken.has(k)); if (j < 0) { j = types.push(t) - 1; named.push(ty(t)); } taken.add(j); return j; });
      slotsOf.set(i, { at, nth, types, name, labels, text, left });
    }
  }
  const header = (i: number, lending = false) => {
    const f = funcs[i];
    return `static ${f.apart ? "LAB_APART " : f.near || slotsOf.has(i) || (lending && small(i)) ? "inline " : ""}${ty(f.result)} ${lending ? bnames.get(i) : names.get(i)}(${f.params.map((t, j) => `${ty(t)} p${j}`).join(", ") || "void"})`;
  };
  const fuel = kept.some((i) => funcs[i].spends || walk(funcs[i].body).some((e) => e.k === "budget"));
  const math = opts.math === "fdlibm" && kept.some((i) => walk(funcs[i].body).some((e) => e.k === "op" && e.op in FDLIBM));
  // `item at` put in place, its stand-in made only past the end (C265,
  // C268; item-reads.ts).
  if (!(typeof process !== "undefined" && process.env.NO_ITEM_READS)) itemReads({ ...lowered, funcs }, kept);
  for (const i of kept) funcs[i].body = sunk(readFirst(funcs[i], funcs));
  // A call whose answer is let to a local and given back as it is, at the
  // end of a function, is a tail call (C242): a tree's lookup going on
  // into a branch is then a round of a loop, and a call of something
  // with one answer or none passes its status on as it is.
  for (const i of kept) funcs[i].body = tailLets(funcs[i].body);
  // Closures that never leave the function making them live in its frame
  // (C327e, frames.ts), read once the bodies are as they'll be printed.
  const inFrame = process.env.NO_FRAMES ? new Set<SExpr>() : frames(funcs).closures;
  // Inputs lent, not given (C94, Perceus's borrowed parameters): a record
  // or cell input the body only reads fields of, or lends on in turn, is
  // neither dup'd by the caller nor dropped by the callee. Such a function
  // is written as name_b, which callers in the program call; `name`, the
  // one the host and closures call, gives the inputs back to name_b and
  // drops them after. A loop's inputs are set again each round, so a
  // function that loops keeps its own, unless every round passes it on as
  // it is (C207r: queens' columns, read by `safe`'s loop).
  // (A derivative's maker too, called as a closure's code is, I245.)
  const viaClosure = new Set(kept.flatMap((i) => walk(funcs[i].body).flatMap((e) => (e.k === "closure" ? [e.fn, ...(e.d !== undefined ? [e.d] : [])] : []))));
  // A closure's code is given its closure, input 0, and lends it the same
  // way (C306): a closure called item by item (table of's function, called
  // by its filled loop) is lent to each call, its captures read in place
  // where they are only read or lent on, where before each call took a
  // count of the closure, then of each capture, and gave them all back.
  // The code the closure holds gives the closure back after, as `name`.
  const closureCode = new Set(kept.flatMap((i) => walk(funcs[i].body).flatMap((e) => (e.k === "closure" ? [e.fn] : []))));
  const derivedMaker = new Set(kept.flatMap((i) => walk(funcs[i].body).flatMap((e) => (e.k === "closure" && e.d !== undefined ? [e.d] : []))));
  const lent = new Map<number, Set<number>>();
  for (const i of kept) {
    const f = funcs[i];
    // (What is lent is given back after a call, so no call of it is last.)
    if (groups.has(i)) continue;
    if (viaClosure.has(i)) {
      if (!process.env.NO_LENT_CLOSURES && closureCode.has(i) && !derivedMaker.has(i) && f.params.length && isFn(f.params[0])) lent.set(i, new Set([0]));
      continue;
    }
    const rounds = calls(f.body).filter((x) => x.fn === i && x.tail);
    const same = (j: number) => rounds.every((x) => x.args[j].k === "local" && (x.args[j] as { i: number }).i === j);
    // One that makes a new value of the input's type is an update (machine's
    // `stored`): it keeps the input, so the fields it moves on have one
    // holder and are changed in place.
    const made = new Set(walk(f.body).flatMap((e) => (e.k === "make" || e.k === "new" || e.k === "list" ? [e.t.key] : [])));
    const shared = (t: LType) => ((isRecord(t) && !t.mutable && counted(t)) || isData(t)) && !made.has((t as RType).key);
    // A table only read, as an array is (round 13 P5). Data walked by a
    // loop, each round going on with the input or a part of it (C241:
    // scan's tree lookups and list walks), checked below with the rounds.
    const c = new Set(f.params.flatMap((t, j) => ((!rounds.length && shared(t)) || (rounds.length && isData(t) && shared(t)) || (rounds.length && isRecord(t) && shared(t) && same(j)) || (isArray(t) && same(j)) || (isTable(t) && (!rounds.length || same(j))) ? [j] : [])));
    if (c.size) lent.set(i, c);
  }
  // Whether e uses local j other than as a field's record or a lent input.
  // A local let to j, or a case's on j, is j under another name (C241):
  // what it does counts as j's.
  const owns = (e: SExpr, j: number): boolean => {
    if (e.k === "local") return e.i === j;
    if (e.k === "let" && e.value.k === "local" && e.value.i === j) return owns(e.body, j) || owns(e.body, e.i);
    if (e.k === "case" && e.scrut.k === "local" && e.scrut.i === j) return e.arms.some((a) => !!a && (owns(a, j) || owns(a, e.s)));
    if ((e.k === "get" || e.k === "field" || e.k === "tag") && e.rec.k === "local" && e.rec.i === j) return false;
    // An array's item or length read from it (C207g, C207r).
    if (e.k === "rt" && /^(array\.(get|length|at)\.a|table\.at\.t)\d+$/.test(e.fn) && e.args[0].k === "local" && e.args[0].i === j) return e.args.slice(1).some((x) => owns(x, j));
    if (e.k === "call") return e.args.some((a, k) => (a.k === "local" && a.i === j ? !lent.get(e.fn)?.has(k) : owns(a, j)));
    return kids(e).some((x) => owns(x, j));
  };
  // Nor one whose array or table field it takes out (swarm's `tick`
  // giving its map to `moved`): lent, the caller still holds that field,
  // so each change to it is a copy or a new version rather than in place.
  // A field let to a local that is only read or lent on in turn is not
  // taken out (C58l: `pool item` reads its pool's items and generations).
  // So is a record with such a field, at any depth: who changes it holds
  // what is in it (the order book's `left over`, taking its book out of a
  // pair).
  const holdsBox = (t: LType, seen: string[] = []): boolean => isArray(t) || isTable(t) || (isRecord(t) && !seen.includes(t.key) && t.fields.some((f) => holdsBox(f.t, [...seen, t.key])));
  const partOf = (e: SExpr, j: number): e is SExpr & { k: "get" } => e.k === "get" && ((e.rec.k === "local" && e.rec.i === j) || partOf(e.rec, j));
  const container = (e: SExpr, j: number): boolean => {
    if (partOf(e, j)) return holdsBox(e.t.fields[e.i].t);
    if (e.k === "let" && partOf(e.value, j)) return (holdsBox(e.value.t.fields[e.value.i].t) && (owns(e.body, e.i) || container(e.body, e.i))) || container(e.body, j);
    // A record given to a call that only reads it isn't taken out either
    // (mnist's `pixel`, a byte of its digits' Bytes).
    if (e.k === "call") return e.args.some((x, k) => !(partOf(x, j) && isRecord(x.t.fields[x.i].t) && lent.get(e.fn)?.has(k)) && container(x, j));
    return kids(e).some((x) => container(x, j));
  };
  // Each round of a loop goes on, at a lent data input, with one of the
  // function's lent inputs or a part of one it holds no count of (C241):
  // the loop's input is set again without a count taken or given back.
  const roundsLend = (i: number, j: number): boolean => {
    const f = funcs[i];
    if (!isData(f.params[j])) return true;
    const rounds = calls(f.body).filter((x) => x.fn === i && x.tail);
    if (!rounds.length) return true;
    const held = borrowed(f.body, lent.get(i)!, owns);
    return rounds.every((x) => x.args[j].k === "local" && held.has((x.args[j] as { i: number }).i));
  };
  for (let more = true; more;) {
    more = false;
    for (const [i, ps] of lent) for (const j of [...ps]) if (owns(funcs[i].body, j) || container(funcs[i].body, j) || !roundsLend(i, j)) { ps.delete(j); more = true; }
  }
  for (const [i, ps] of [...lent]) if (!ps.size) lent.delete(i);
  const bnames = new Map([...lent.keys()].map((i) => [i, ident(`${names.get(i)}_b`)]));
  // The page's draws (G29f1): each site's WGSL module and leaves, as
  // gpu-draws.ts writes them for JavaScript, and the types each draw
  // that was printed gives its site.
  const drawsUsed = new Map<number, LType[]>();
  // Counted (`ters allocations`): each expression that may make a cell or
  // copy an array is a place, and the C written says which one it is at.
  const notes: Notes | null = opts.counted ? { funcs, places: [], inFrame, again: new Set(), calls: [] } : null;
  const placeOf = new Map<SExpr, number>();
  let here: { e: SExpr; f: SFunc } | null = null;
  const PLACED = new Set<SExpr["k"]>(["rt", "world", "make", "new", "list", "closure", "field"]);
  const placeNo = (): number => {
    const { e, f } = here!;
    let n = placeOf.get(e);
    if (n === undefined) { placeOf.set(e, (n = placeOf.size + 1)); notes!.places.push({ f, e }); }
    return n;
  };
  // An expression of C (or a statement, `whole`), said to be at this place.
  const noted = (c: string): string => (here && PLACED.has(here.e.k) ? `LAB_NT_AT(${placeNo()}, ${c})` : c);
  const text = kept.map((i) => func(funcs[i], i));
  // Each draw printed (G29f1): a function packing its mesh, instances
  // and captures as its site's words, each leaf a 4-byte word as
  // gpu-frame.ts `put` writes it (a Float64 as an f32, an Int as an i32,
  // a Bool as 0 or 1). The mesh is packed once while it is the same
  // lists (held, so they aren't freed and their addresses taken again),
  // and shared by the draws made of it; its `gen` tells the host when it
  // changed.
  const drawC = (): string[] => {
    if (!drawsUsed.size) return [];
    const leafC = (v: string, t: LType, l: Leaf, w: string): string => {
      let x = v, at: LType = t;
      for (const j of l.path) {
        if (!isRecord(at)) throw new Error(`a draw's leaf isn't in a record (${JSON.stringify(l.path)})`);
        x = at.mutable ? `((${sname.get(at.key)} *)${x})->f${j}` : `${x}.f${j}`;
        at = at.fields[j].t;
      }
      if (at === "f64") return `lab__wf(&${w}, ${x});`;
      if (isRecord(at) && isFloat32(at)) return `lab__wf(&${w}, ${x}.f0);`;
      if (at === "int") return `${w} = (uint32_t)(int32_t)(LAB_IS_SMALL(${x}) ? LAB_VAL(${x}) : 0);`;
      if (at === "int32") return `${w} = (uint32_t)(int32_t)(${x});`;
      if (at === "i32") return `${w} = (${x}) ? 1u : 0u;`;
      throw new Error(`a draw's leaf isn't a number or a Bool`);
    };
    const listOf = (t: LType) => {
      if (!isData(t)) throw new Error(`a draw's instances or corners aren't a List (${(t as { name?: string }).name ?? t})`);
      const c = t.cases.findIndex((x) => x.fields.length > 0), C = cname(t, c);
      const head = t.cases[c].fields.findIndex((x) => x.t !== t), rest = t.cases[c].fields.findIndex((x) => x.t === t);
      return { each: (l: string, x: string) => `for (lab_cell *${x} = ${l}; ${x}->tag == ${c}; ${x} = ((${C} *)${x})->f${rest})`, head: (x: string) => `((${C} *)${x})->f${head}`, t: t.cases[c].fields[head].t };
    };
    const out = [`static uint32_t lab__mesh_gen = 0;
static LAB_INLINE void lab__wf(uint32_t *w, double x) { float g = (float)x; memcpy(w, &g, 4); }
static void lab__mesh_release(lab_mesh *m) { if (--m->rc) return; lab_drop(m->corners); lab_drop(m->tris); free(m); }`];
    for (const [k, ts] of [...drawsUsed].sort((a, b) => a[0] - b[0])) {
      const site = drawn.sites[k], [MT, IT, ...CT] = ts;
      if (!isRecord(MT) || MT.fields.length !== 2) throw new Error("a draw's mesh isn't a Mesh");
      const mesh = (j: number) => (MT.mutable ? `((${sname.get(MT.key)} *)m)->f${j}` : `m.f${j}`);
      const corners = listOf(MT.fields[0].t), tris = listOf(MT.fields[1].t), items = listOf(IT);
      const nu = Math.max(4, Math.ceil(site.caps.reduce((a, l) => a + l.length, 0) / 4) * 4), ip = site.instance.length, cp = site.corner.length;
      let at = 0;
      const caps = site.caps.flatMap((ls, j) => ls.map((l) => leafC(`c${j}`, CT[j], l, `d->w[${at++}]`)));
      // One made in a job on the threads (I1606) has a mesh of its own: the
      // site's is the main thread's, and holds counts, which a job doesn't take.
      const here = (then: string) => (threads ? `if (!lab_in_par) { ${then} }` : then);
      out.push(`static lab_mesh *lab__mesh_${k} = 0;
static lab_cell *lab__draw_${k}(${[`${ty(MT)} m`, `${ty(IT)} xs`, ...CT.map((t, j) => `${ty(t)} c${j}`)].join(", ")}) {
  lab_cell *mc = ${mesh(0)}, *mt = ${mesh(1)};
  lab_mesh *me = ${threads ? "lab_in_par ? 0 : " : ""}lab__mesh_${k};
  if (!me || me->corners != mc || me->tris != mt) {
    uint32_t nc = 0, nt = 0;
    ${corners.each("mc", "x")} nc++;
    ${tris.each("mt", "x")} nt++;
    me = malloc(sizeof(lab_mesh) + 4 * ((size_t)nc * ${cp} + nt + 1));
    if (!me) lab_oom();
    me->rc = 1; me->nc = nc; me->nt = nt; me->gen = ${threads ? "__atomic_add_fetch(&lab__mesh_gen, 1, __ATOMIC_RELAXED)" : "++lab__mesh_gen"}; me->corners = mc; me->tris = mt; lab_dup(mc); lab_dup(mt);
    uint32_t *w = me->w;
    ${corners.each("mc", "x")} { ${ty(corners.t)} v = ${corners.head("x")}; ${site.corner.map((l, j) => leafC("v", corners.t, l, `w[${j}]`)).join(" ")} w += ${cp}; }
    ${tris.each("mt", "x")} { ${ty(tris.t)} v = ${tris.head("x")}; ${leafC("v", tris.t, { path: [], kind: "i32" }, "*w")} w++; }
    ${here(`if (lab__mesh_${k}) { lab__mesh_release(lab__mesh_${k}); } lab__mesh_${k} = me; me->rc++;`)}
  } else me->rc++;
  uint32_t n = 0;
  ${items.each("xs", "x")} n++;
  lab_draw *d = lab_new(sizeof(lab_draw) + 4 * ((size_t)${nu} + (size_t)n * ${ip}), LAB_DRAW_T, 0);
  d->site = ${k}; d->n = n; d->nu = ${nu}; d->mesh = me;
  memset(d->w, 0, 4 * ${nu});
  ${caps.join("\n  ")}
  uint32_t *w = d->w + ${nu};
  ${items.each("xs", "x")} { ${ty(items.t)} v = ${items.head("x")}; ${site.instance.map((l, j) => leafC("v", items.t, l, `w[${j}]`)).join(" ")} w += ${ip}; }
  ${[drop(MT, "m"), drop(IT, "xs"), ...CT.map((t, j) => (counted(t) ? drop(t, `c${j}`) : ""))].filter(Boolean).join(" ")}
  return (lab_cell *)d;
}`);
    }
    // The sites, for the host: each one's module, its words for the
    // captures (a multiple of 4), an instance and a corner, and whether
    // its colour has an alpha (see-through, drawn without writing depth).
    const all = Object.keys(drawn.sites).map(Number), most = all.length ? Math.max(...all) + 1 : 0;
    out.push(`static const ters_draw_site ters_draw_sites[] = {\n${Array.from({ length: most }, (_, k) => { const s = drawn.sites[k]; return s ? `  { ${JSON.stringify(s.wgsl)}, ${Math.max(4, Math.ceil(s.caps.reduce((a, l) => a + l.length, 0) / 4) * 4)}, ${s.instance.length}, ${s.corner.length}, ${s.colour} },` : "  { 0, 0, 0, 0, 0 },"; }).join("\n")}\n  { 0, 0, 0, 0, 0 }\n};\nstatic const int ters_draw_nsites = ${most};`);
    return out;
  };
  // Arrays of records kept as columns (C60 c2d): a buffer's slots hold
  // field 0 of every slot, then field 1 of every slot, and so on, where
  // the program reads its items field by field (columns.ts) and nothing
  // walks the buffer as whole items in place (threads, keys). Fields of
  // eight bytes only, so each column stays aligned whatever the room.
  const colsOf = new Set<string>();
  // A Float32 (L286, C309) is held as binary32: its one Float64, rounded
  // to a binary32 at every step, is a float exactly, so it is written to
  // the float and read back as the same double.
  const binary32 = (r: RType): boolean => isFloat32(r);
  for (const a of arrays.values()) {
    const r = a.item;
    if (!isRecord(r) || r.mutable || binary32(r) || !r.fields.length || !r.fields.every((x) => ["double", "lab_int", "lab_cell *"].includes(ty(x.t)))) continue;
    if (![...arrayFns].some((fn) => { const m = COL_FN.exec(fn); return !!m && Number(m[4]) === a.index && m[1].startsWith("get"); })) continue;
    if ([...pars.values()].some((p) => p.ta.key === a.key || p.to.key === a.key) || keyArrays.some(([, , ai]) => ai === a.index)) continue;
    colsOf.add(a.key);
  }
  // Field f of slot k of buffer b, of an array kept as columns.
  const colAt = (a: AType, b: string, k: string, f: number) => `((${ty((a.item as RType).fields[f].t)} *)((char *)${b}->it + (size_t)${b}->cap * ${8 * f}))[${k}]`;
  const ints = opts.main !== undefined || rts.size > 0 || hostsUsed.size > 0 || arrayFns.size > 0 || statics.size > 0 || kept.some((i) => [...funcs[i].params, ...funcs[i].locals, funcs[i].result].some((t) => mentions(t)));
  const cells = ints || tnum.size > 0 || kept.some((i) => funcs[i].partial);
  const tests = opts.harness ? harness() : "";

  // Records in the order they hold each other: a record's struct holds
  // another (not a box, which is a cell) by value, so the inner one is
  // declared first, and its dup, drop and dec too (C91: machine's
  // `(Int, (Instr, Int))`).
  const inOrder: RType[] = [];
  const place = (r: RType) => {
    if (inOrder.includes(r)) return;
    for (const x of r.fields) if (isRecord(x.t) && !x.t.mutable) { const inner = records.get(x.t.key); if (inner && inner !== r) place(inner); }
    inOrder.push(r);
  };
  for (const r of records.values()) place(r);
  // An array is a view held as a value (C327c): its buffer counted, its
  // start and length, put in a record's or a cell's field as it is. Before
  // the records and cells that may hold one.
  const types: string[] = [...arrays.values()].map((a) => `typedef struct { lab_cell *b; uint32_t s, n; } ${aname.get(a.key)!.view}; // an array: n items of buffer b from s`);
  // A file's bytes as they are (C350): a Bytes's list cell then, its list
  // made when first read.
  // A draw packed for the host (G29f1): its site, its instances' count,
  // its words (the captures, nu of them, then the instances) and its mesh.
  if (drawsUsed.size) types.push("#define LAB_DRAW_T 65532", "#include <string.h>", "typedef struct lab_mesh { uint32_t rc, nc, nt, gen; lab_cell *corners, *tris; uint32_t w[]; } lab_mesh; // corners' words, then the triangles' indices", "typedef struct { lab_cell h; int32_t site; uint32_t n, nu; lab_mesh *mesh; uint32_t w[]; } lab_draw;", "static void lab__mesh_release(lab_mesh *m);", "typedef struct { const char *wgsl; int caps, instance, corner, colour; } ters_draw_site;");
  if (rawBytes) types.push("#define LAB_BYTES_T 65533", "typedef struct { lab_cell h; lab_cell *list; uint32_t n; uint8_t b[]; } lab_bytes; // a file's bytes, and their list once read", "static lab_cell *lab__bytes_list(lab_cell *c);");
  for (const r of inOrder) {
    const n = sname.get(r.key)!;
    types.push(r.mutable
      ? `typedef struct { lab_cell h; ${r.fields.map((x, j) => `${ty(x.t)} f${j};`).join(" ")} } ${n}; // a box`
      : `typedef struct { ${r.fields.map((x, j) => `${binary32(r) ? "float" : ty(x.t)} f${j};`).join(" ") || "char none;"} } ${n}; // ${r.name}: ${r.fields.map((x) => x.name).join(", ")}`);
  }
  for (const d of data.values()) {
    if (d.cases.length > 256) throw new Error(`${d.name} has ${d.cases.length} cases; a cell's tag in C holds 256`);
    d.cases.forEach((c, j) => {
      const n = cname(d, j);
      types.push(c.fields.length
        ? `typedef struct { lab_cell h; ${c.fields.map((x, k) => `${ty(x.t)} f${k};`).join(" ")} } ${n}; // ${d.name} ${c.name}: ${c.fields.map((x) => x.name).join(", ")}`
        : `static lab_cell ${n} = { 0, ${tnum.get(d.key)}, ${j} }; // ${d.name} ${c.name}`);
    });
  }
  // A function type's code takes the closure, then the inputs.
  for (const a of arrays.values()) {
    const n = aname.get(a.key)!;
    // An array of Ints keeps bytes one a slot (L189f2): `bytes` set, its
    // items are uint8_t, as the evaluator's Uint8Array (std.ts arrayOfItems).
    types.push(`typedef struct { lab_cell h; uint32_t lo, hi, cap;${a.item === "int" ? " uint8_t bytes;" : ""} ${ty(a.item)} it[]; } ${n.buf}; // an array's buffer: items lo..hi used`);
  }
  for (const t of tables.values()) {
    const K = ty(t.keyT);
    types.push(`typedef struct { uint32_t n, used, cap; uint8_t direct; uint8_t *st; ${K} *ks; ${ty(t.value)} *vs; } lab_Store_t${t.index}; // a table's slots: cap, n full, used full or removed; direct: Int keys each at its own value's slot`,
      `typedef struct { lab_cell h; lab_Store_t${t.index} *cur; lab_cell *next; ${K} key; ${ty(t.value)} old; uint8_t had; } lab_Table_t${t.index}; // a version: the newest holds the slots (cur), an older one the change from the next (key had old or was absent)`);
  }
  for (const [k, t] of fns) types.push(`typedef ${ty(t.result)} (*${fname.get(k)})(${["lab_cell *", ...t.params.map(ty)].join(", ")});`);
  // A closure of a type `derivative` is asked of holds its derivative's
  // maker after its code (I245), as lab_dclosure reads it.
  if (derived.size) types.push("typedef struct { lab_cell h; void (*code)(void); void (*d)(void); } lab_dclosure;");
  for (const s of shaped) types.push(`typedef struct { lab_cell h; void (*code)(void); ${derived.has(shapes[s].t.key) ? "void (*d)(void); " : ""}${shapes[s].caps.map((x, j) => `${ty(x)} c${j};`).join(" ")} } ${shapeName.get(s)};`);
  // Dup and drop for records that hold counts, and each cell type's
  // fields given up when its cell goes.
  const counts: string[] = [...arrays.values()].flatMap((a) => {
    const n = aname.get(a.key)!.view;
    return [
      `static inline ${n} ${n}_dup(${n} a) { lab_dup(a.b); return a; }`,
      `static inline void ${n}_drop(${n} a) { lab_drop(a.b); }`,
      `static inline void ${n}_dec(${n} a) { lab_dec(a.b); }`,
      ...(threads ? [`static inline void ${n}_share(${n} a) { lab_share(a.b); }`, `static inline void ${n}__hold(${n} a) { lab__hold(a.b); }`] : []),
    ];
  });
  for (const r of inOrder) {
    if (!counted(r) || r.mutable) continue;
    const n = sname.get(r.key)!;
    const parts = r.fields.map((x, j) => ({ t: x.t, at: `r.f${j}` })).filter((x) => counted(x.t));
    counts.push(
      `static inline ${n} ${n}_dup(${n} r) { ${parts.map((x) => `${dup(x.t, x.at)};`).join(" ")} return r; }`,
      `static inline void ${n}_drop(${n} r) { ${parts.map((x) => drop(x.t, x.at)).join(" ")} }`,
      `static inline void ${n}_dec(${n} r) { ${parts.map((x) => dec(x.t, x.at)).join(" ")} }`,
      ...(threads ? [`static inline void ${n}_share(${n} r) { ${parts.map((x) => share(x.t, x.at)).join(" ")} }`, `static inline void ${n}__hold(${n} r) { ${parts.map((x) => hold(x.t, x.at)).join(" ")} }`] : []),
    );
  }
  const fieldsOf: string[] = [], sharesOf: string[] = [], holdsOf: string[] = [];
  // A box with more than one field too: a slot of simulated's (its ticket,
  // its rest, its value) gave up only its first, a number, so each was kept
  // for good with all it held (GR4).
  const boxFields = (out: string[], b: RType, each: (t: LType, x: string) => string) => {
    const ks = b.fields.map((x, k) => ({ t: x.t, at: `((${sname.get(b.key)} *)c)->f${k}` })).filter((x) => counted(x.t));
    out.push(ks.length ? `case ${tnum.get(b.key)}: ${ks.map((x) => each(x.t, x.at)).join(" ")} break;` : "");
  };
  const kidsOf = (out: string[], each: (t: LType, x: string) => string) => {
    for (const d of data.values()) {
      if (stackOf(d)) {
        out.push(`case ${tnum.get(d.key)}: { lab_stack *s = (lab_stack *)c; for (uint32_t k = 0; k < s->n; k++) ${each(d.cases[1].fields[0].t, "s->it[k]")}${out === fieldsOf ? " if (s->it != s->in) free(s->it);" : ""} } break;`);
        continue;
      }
      const arms = d.cases.map((c, j) => {
        const ks = c.fields.map((x, k) => ({ t: x.t, at: `((${cname(d, j)} *)c)->f${k}`, size: isSize(d, j, k) })).filter((x) => counted(x.t) && !x.size);
        return ks.length ? `case ${j}: ${ks.map((x) => each(x.t, x.at)).join(" ")} break;` : "";
      }).filter(Boolean);
      out.push(arms.length ? `case ${tnum.get(d.key)}: switch (c->tag) { ${arms.join(" ")} } break;` : "");
    }
    for (const a of arrays.values()) {
      const n = aname.get(a.key)!;
      const ks = colsOf.has(a.key) ? (a.item as RType).fields.map((x, f) => (counted(x.t) ? each(x.t, colAt(a, "b", "k", f)) : "")).join(" ") : "";
      if (counted(a.item)) out.push(`case ${tnum.get(`buf ${a.key}`)}: { ${n.buf} *b = (${n.buf} *)c; ${a.item === "int" ? "if (!b->bytes) " : ""}for (uint32_t k = b->lo; k < b->hi; k++) ${colsOf.has(a.key) ? `{ ${ks} }` : each(a.item, "b->it[k]")} } break;`);
    }
    for (const s of shaped) {
      const ks = shapes[s].caps.map((x, j) => (counted(x) ? each(x, `((${shapeName.get(s)} *)c)->c${j}`) : "")).filter(Boolean);
      out.push(ks.length ? `case ${tnum.get(`shape ${s}`)}: ${ks.join(" ")} break;` : "");
    }
  };
  kidsOf(fieldsOf, dec);
  if (threads) {
    kidsOf(sharesOf, share);
    kidsOf(holdsOf, hold);
    for (const b of boxes) boxFields(holdsOf, b, hold);
    for (const t of tables.values()) {
      const T = `lab_Table_t${t.index}`, k = counted(t.keyT) ? hold(t.keyT, "b->ks[j]") : "";
      const v = (x: string) => (counted(t.value) ? hold(t.value, x) : "");
      holdsOf.push(`case ${tnum.get(`table ${t.key}`)}: { ${T} *v = (${T} *)c; lab_Store_t${t.index} *b = v->cur; if (b) { for (uint32_t j = 0; j < b->cap; j++) if (b->st[j] == 1) { ${k} ${v("b->vs[j]")} } } else { ${k.replace("b->ks[j]", "v->key")} if (v->had) { ${v("v->old")} } lab__hold(v->next); } } break;`);
    }
    for (const k of boxes.map((b) => b.key)) sharesOf.push(`case ${tnum.get(k)}: lab_share_no = 1; break;`);
    // A table read on the threads (examples/herd's map, its function
    // reading the animals): its newest version, whose store nobody changes
    // while they run; an older one is rerooted when read, so it stays here.
    for (const t of tables.values()) sharesOf.push(`case ${tnum.get(`table ${t.key}`)}: ${tableUsed(t) ? `lab__share_t${t.index}(c);` : "lab_share_no = 1;"} break;`);
  }
  if (rts.has("handlers.more")) fieldsOf.push("case 65535: lab__hframes_fields(c); break;");
  if (drawsUsed.size) { fieldsOf.push("case LAB_DRAW_T: lab__mesh_release(((lab_draw *)c)->mesh); break;"); if (threads) sharesOf.push("case LAB_DRAW_T: lab_share_no = 1; break;"), holdsOf.push("case LAB_DRAW_T: lab__hold(((lab_draw *)c)->mesh->corners); lab__hold(((lab_draw *)c)->mesh->tris); break;"); }
  // A file's bytes give up their list (C350); shared, it is made first.
  if (rawBytes) { fieldsOf.push("case LAB_BYTES_T: lab_dec(((lab_bytes *)c)->list); break;"); if (threads) { sharesOf.push("case LAB_BYTES_T: lab_share(lab__bytes_list(c)); break;"); holdsOf.push("case LAB_BYTES_T: lab__hold(((lab_bytes *)c)->list); break;"); } }
  // A text's view gives up its base (I222).
  if (ints) { fieldsOf.push("case LAB_TEXT_T: lab_dec(((lab_text *)c)->base); break;"); if (threads) { sharesOf.push("case LAB_TEXT_T: lab_share(((lab_text *)c)->base); break;"); holdsOf.push("case LAB_TEXT_T: lab__hold(((lab_text *)c)->base); break;"); } }
  for (const b of boxes) boxFields(fieldsOf, b, dec);
  for (const t of tables.values()) {
    const T = `lab_Table_t${t.index}`, k = counted(t.keyT) ? dec(t.keyT, "b->ks[j]") : "";
    const v = (x: string) => (counted(t.value) ? dec(t.value, x) : "");
    fieldsOf.push(`case ${tnum.get(`table ${t.key}`)}: { ${T} *v = (${T} *)c; lab_Store_t${t.index} *b = v->cur; if (b) { for (uint32_t j = 0; j < b->cap; j++) if (b->st[j] == 1) { ${k} ${v("b->vs[j]")} } free(b->st); free(b->ks); free(b->vs); free(b); } else { ${k.replace("b->ks[j]", "v->key")} if (v->had) { ${v("v->old")} } lab_dec(v->next); } } break;`);
  }

  // A page's events are logged with TERS_LOG set (L280d), as a browser
  // page's are: its runtime (pageC) writes them.
  if (opts.main !== undefined && opts.page) rts.add("world.log");
  const world = [...rts].some((x) => x.startsWith("world."));
  const entry = opts.main === undefined ? "" : opts.page ? pageC(opts.main, opts.page) : program(opts.main);
  const TL = threads ? "_Thread_local " : "";
  const stops = text.some((t) => t.includes("lab_stop(")) || rts.has("world.stopWith") || !!opts.harness;
  // Matrix products shared out to threads of their own (C306d, PRODUCTS_POOL_C).
  const shared = text.some((t) => t.includes("lab_sp_share("));
  const fuelled = int32Used.size > 0 || text.some((t) => t.includes("lab_fuel"));
  const c = [
    ...(rts.has("fibers") ? [FIBERS_FIRST] : []),
    ...(world ? [POSIX] : []),
    "// Generated by compiler/src/c.ts from a typed program. Do not edit.",
    "// Build with -ffp-contract=off (and -msse2 -mfpmath=sse on 32-bit x86):",
    "// the numbers are then the evaluator's, bit for bit.",
    "#pragma STDC FP_CONTRACT OFF",
    // MinGW's printf, not the old msvcrt's (three digits of exponent).
    "#if defined(_WIN32) && !defined(__USE_MINGW_ANSI_STDIO)",
    "#define __USE_MINGW_ANSI_STDIO 1",
    "#endif",
    "#include <stddef.h>",
    "#include <stdint.h>",
    "#include <stdio.h>",
    "#include <stdlib.h>",
    "#include <math.h>",
    // What's written inline is put in place (C333): gcc and clang left
    // small reads (an array's item, a leaf) as calls in mnist's hottest
    // loops otherwise.
    "#if defined(__GNUC__)",
    "#define LAB_INLINE inline __attribute__((always_inline))",
    // And a loop kept apart (C336): put into its caller, gcc kept its sum
    // in memory, not a register.
    "#define LAB_APART __attribute__((noinline))",
    "#define LAB_RARE(x) __builtin_expect(!!(x), 0)",
    // Kept out of the loops that seldom come to it.
    "#define LAB_COLD __attribute__((noinline, cold))",
    "#else",
    "#define LAB_INLINE inline",
    "#define LAB_APART",
    "#define LAB_RARE(x) (x)",
    "#define LAB_COLD",
    "#endif",
    ...(world ? [WORLD_H] : []),
    ...(entry || threads || shared ? ["#include <pthread.h>", PTHREAD_STACK] : []),
    ...(threads ? ["#include <string.h>", "#include <time.h>", "#include <unistd.h>"] : shared ? ["#include <unistd.h>"] : []),
    ...(math ? [FDLIBM_C] : []),
    ...(cells ? [cellsC(threads, notes ? notesC(notes.places.length) : "")] : []),
    ...(ints ? [BASE] : []),
    ...(threads ? [SHARE_C] : []),
    "",
    ...types,
    ...([...data.values()].some(stackOf) ? [stackC(TL)] : []),
    ...counts,
    ...(keeps ? [readsC(!!opts.page, threads)] : []),
    ...(rts.has("handlers.more") ? ["static void lab__hframes_fields(lab_cell *c);"] : []),
    ...(cells ? [`static void lab_fields(lab_cell *c) { switch (c->type) { ${fieldsOf.filter(Boolean).join(" ")} default: break; } }`] : []),
    ...(threads ? [...[...tables.values()].filter(tableUsed).map((t) => `static void lab__share_t${t.index}(lab_cell *c);`), `static void lab_shares(lab_cell *c) { switch (c->type) { ${sharesOf.filter(Boolean).join(" ")} default: break; } }`, `static void lab__holds(lab_cell *c) { switch (c->type) { ${holdsOf.filter(Boolean).join(" ")} default: break; } }`] : []),
    ...(text.some((t) => t.includes("lab_none")) ? [`static ${TL}int lab_none = 0; // no answer inside a search (C166)`] : []),
    ...(int32Used.size || text.some((t) => t.includes("lab_fuel")) ? [`static ${TL}double lab_fuel = INFINITY; // outside any budget, as much as it takes`] : []),
    ...[...int32Used].map((op) => INT32_C[op]!),
    ...(i64Used ? [I64_C] : []),
    ...(text.some((t) => t.includes("lab__small_size(")) ? [SMALL_SIZE_C] : []),
    ...(i64vUsed ? [I64V_C] : []),
    ...(text.some((t) => t.includes("lab_mod(")) ? ["static double lab_mod(double a, double b) { return fmod(fmod(a, b) + b, b); }"] : []),
    // A Float64 with no answer or too big (L125c2, stops.ts): the reason
    // to standard error and exit 1, as an Abort nothing handled does.
    // A stop with a reason (L51c) is number -1, its words in lab_stop_why.
    ...(text.some((t) => t.includes("lab_stop(")) || rts.has("world.stopWith") || opts.harness ? [`static const char *lab_stops[] = { ${STOPS.map((x) => JSON.stringify(x)).join(", ")} };`, "#include <setjmp.h>",
      // The test harness goes on to its next call instead (lab_stop_at).
      `static ${TL}jmp_buf *lab_stop_at = 0; static ${TL}int lab_stopped = 0;`,
      `static ${TL}const char *lab_stop_why = 0; static ${TL}size_t lab_stop_n = 0;`,
      // Each stop site's definition (C143b), printed after the reason.
      `static const char *lab_sites[] = { ${[...(lowered.stops ?? []).map((x) => JSON.stringify(x.name ?? "")), "0"].join(", ")} };`,
      "static double lab_stop(double i) { if (lab_stop_at) { lab_stopped = (int)i; longjmp(*lab_stop_at, 1); } fflush(stdout); int s = (int)i / " + SITES + " - 1; if (i < 0) fprintf(stderr, \"%.*s\\n\", (int)lab_stop_n, lab_stop_why ? lab_stop_why : \"\"); else if (s >= 0 && s < " + (lowered.stops?.length ?? 0) + " && lab_sites[s][0]) fprintf(stderr, \"%s (in %s)\\n\", lab_stops[(int)i % " + SITES + "], lab_sites[s]); else fprintf(stderr, \"%s\\n\", lab_stops[(int)i % " + SITES + "]); exit(1); }"] : []),
    ...[...statics.values()].map((x) => x.decl),
    ...(rts.size ? ["", runtimeC(rts, listNames, TL)] : []),
    ...(hostsUsed.size ? ["", HOST_RT, "// hosts/c.c", opts.hosts!.c!, "", ...[...hostsUsed].map(([op, n]) => hostWrapper(opts.hosts!.ops[Object.keys(opts.hosts!.ops).find((k) => opts.hosts!.ops[k].op === op)!], n, hostTypes.get(op)!))] : []),
    ...[...arrays.values()].flatMap((a) => arrayC(a)),
    ...[...tables.values()].flatMap((t) => tableC(t)),
    ...(splits ? [splitC(TL)] : []),
    ...(i64RangeUsed ? [i64RangeC(splits)] : []),
    ...(threads ? [poolC(poolHeld("C")), ...[...countPars.values()].map((x) => countC(x, stops, fuelled)), ...[...pars.values()].map((x) => parC(x, stops, fuelled)), ...[...togethers.values()].map((x) => togetherC(x, stops, fuelled))] : []),
    "",
    ...kept.map((i) => `${header(i)};`),
    ...[...lent.keys()].map((i) => `${header(i, true)};`),
    ...(threads && ranges.size ? [RANGE_C, ...[...ranges].map(([gi, view]) => rangeC(gi, view, fuelled))] : []),
    ...(threads && chunked.size ? chunkedC() : []),
    ...(threads && boths.size ? [dcC(fuelled), ...[...boths].map((gi) => bothC(gi, stops, fuelled))] : []),
    ...[...once].map((i) => (threads
      // Two threads may both make it: the first kept wins, and the other's
      // is never freed (it is never counted either). An array's view is
      // kept beside it, made once too.
      ? isArray(funcs[i].result) ? `static ${ty(funcs[i].result)} *lab_m${i} = 0;\nstatic ${ty(funcs[i].result)} lab_m${i}_make(void) { ${ty(funcs[i].result)} y = ${names.get(i)}(), *x = malloc(sizeof *x), *z = 0; if (!x) lab_oom(); *x = y; lab_forever(y.b); return *(__atomic_compare_exchange_n(&lab_m${i}, &z, x, 0, __ATOMIC_ACQ_REL, __ATOMIC_ACQUIRE) ? x : z); }`
      : `static lab_cell *lab_m${i} = 0;\nstatic lab_cell *lab_m${i}_make(void) { lab_cell *x = ${names.get(i)}(), *z = 0; lab_forever(x); return __atomic_compare_exchange_n(&lab_m${i}, &z, x, 0, __ATOMIC_ACQ_REL, __ATOMIC_ACQUIRE) ? x : z; }`
      : `static ${ty(funcs[i].result)} lab_m${i}; static int lab_m${i}_has = 0;`)),
    ...(opts.harness ? [`static void lab_memo_clear(void) { ${[...once].map((i) => `if (lab_m${i}_has) { ${counted(funcs[i].result) ? drop(funcs[i].result, `lab_m${i}`) : ""} lab_m${i}_has = 0; }`).join(" ")} }`] : []),
    ...drawC(),
    "",
    text.join("\n\n"),
    ...(opts.harness ? ["", tests] : []),
    ...(entry ? ["", entry] : []),
    "",
  ].join("\n").replace(/^static inline /gm, "static LAB_INLINE ");
  return { c, names, refused, ...(notes ? { notes } : {}) };

  // The wrapper of a host's operation: the program's values to C's, the
  // host's answer back, checked as hosts.ts's border checks one from
  // hosts/js.js; a wrong answer, or the host's lab_host_fail, is the
  // program's Abort with the reason. It owns its inputs, as the runtime's
  // functions do.
  function hostWrapper(h: HostOps[string], n: number, t: LType): string {
    const ps = h.ins.map((x, j) => `${HOST_C[x.k]!.lab} p${j}`), name = JSON.stringify(h.name).slice(1, -1);
    const lines = [`static ${ty(t)} lab_host_${n}(${ps.join(", ") || "void"}) {`];
    const fail = (what: string, detail = '""') => [`lab__host_abort("${name}", ${JSON.stringify(what)}, ${detail});`, `return ${zero(t)};`];
    const args: string[] = [], after: string[] = [];
    h.ins.forEach((x, j) => {
      if (x.k === "int") {
        lines.push(`  int big${j} = !LAB_IS_SMALL(p${j}); int64_t a${j} = big${j} ? 0 : LAB_VAL(p${j}); lab_int_drop(p${j});`);
        lines.push(`  if (big${j}) { ${fail("was given an Int too big for int64_t").join(" ")} }`);
        args.push(`a${j}`);
      } else if (x.k === "text") {
        lines.push(`  char *a${j} = lab__host_str(p${j}); lab_drop(p${j});`);
        args.push(`a${j}`); after.push(`free(a${j});`);
      } else if (x.k === "unit") { /* nothing crosses */ } else args.push(`p${j}`);
    });
    const call = `${hostName(h.op)}(${args.join(", ")})`;
    lines.push("  lab_host_why = 0;");
    if (h.out.k === "unit") lines.push(`  ${call};`); else lines.push(`  ${HOST_C[h.out.k]!.host} r = ${call};`);
    lines.push(...after.map((x) => `  ${x}`));
    lines.push(`  if (lab_host_why) { ${fail("failed: ", "lab_host_why").join(" ")} }`);
    switch (h.out.k) {
      case "unit": lines.push(`  return ${zero(t)};`); break;
      case "float": lines.push(`  if (!isfinite(r)) { char g[48]; snprintf(g, sizeof g, "%s, not a finite number", isnan(r) ? "NaN" : r > 0 ? "Infinity" : "-Infinity"); ${fail("gave ", "g").join(" ")} }`, "  return r;"); break;
      case "bool": lines.push(`  if (r != 0 && r != 1) { char g[48]; snprintf(g, sizeof g, "%d, not true (1) or false (0)", r); ${fail("gave ", "g").join(" ")} }`, "  return r;"); break;
      case "int": lines.push("  return lab__int64(r);"); break;
      case "text": lines.push(`  if (!r) { ${fail("gave nothing, not a text").join(" ")} }`, "  return lab__text_of(r, strlen(r));"); break;
    }
    lines.push("}");
    return lines.join("\n");
  }

  // A page on a view host (C199b, NATIVE-APPS.md): main's Html mounted as
  // the host's views, kept as a tree of what was drawn. After each event
  // every text, attribute and part runs again and the host is told only
  // what changed; a part's new Html is laid over what it drew, element by
  // element, where the tags and attributes are the same.
  function pageC(def: string, mode: "api" | "headless" | "ui" | "ui-headless"): string {
    const i = kept.find((j) => funcs[j].def === def && !funcs[j].inner);
    if (i === undefined) {
      const j = funcs.findIndex((g) => g.def === def && !g.inner);
      throw new Error(`main isn't in C: it ${(j < 0 ? lowered.refused.get(def as never) ?? "isn't lowered" : refused.get(j)!).replace(/^it /, "")}`);
    }
    const H = funcs[i].result as DType;
    const ci = (t: DType, v: string) => t.cases.findIndex((c) => c.variant === v);
    if (!H || typeof H !== "object" || !("cases" in H) || H.def !== "std.html") throw new Error("main isn't a page: it doesn't give Html");
    const el = ci(H, "std.html.element"), tx = ci(H, "std.html.text"), pt = ci(H, "std.html.part");
    const LA = H.cases[el].fields[1].t as DType, LH = H.cases[el].fields[2].t as DType;
    const consOf = (l: DType) => { const c = l.cases.findIndex((x) => x.fields.length > 0); return { c, head: l.cases[c].fields.findIndex((x) => x.t !== l), rest: l.cases[c].fields.findIndex((x) => x.t === l) }; };
    const la = consOf(LA), lh = consOf(LH);
    const A = LA.cases[la.c].fields[la.head].t as DType;
    const pr = ci(A, "std.attribute.property"), on = ci(A, "std.attribute.on");
    const TF = H.cases[tx].fields[0].t as FType, PF = H.cases[pt].fields[0].t as FType, VF = A.cases[pr].fields[1].t as FType, EF = A.cases[on].fields[1].t as FType;
    const E = EF.params[0] as RType;
    // A page's sound (C217): listen's input and its block function, from
    // a List Float64 to a List Float64.
    const li = ci(A, "std.attribute.listen"), ls = ci(A, "std.attribute.listen in stereo");
    const SF = li >= 0 ? (A.cases[li].fields[1].t as FType) : null, IN = li >= 0 ? (A.cases[li].fields[0].t as DType) : null;
    const listOf = (t: unknown) => {
      const d = t as DType;
      if (!d || typeof d !== "object" || !("cases" in d) || d.cases.length !== 2) return null;
      const tag = d.cases.findIndex((c) => c.fields.length > 0), head = tag < 0 ? -1 : d.cases[tag].fields.findIndex((x) => x.t !== d);
      return tag < 0 || head < 0 || d.cases[tag].fields[head].t !== "f64" ? null : { d, cons: cname(d, tag), nil: cname(d, 1 - tag), type: tnum.get(d.key)!, tag, head, rest: 1 - head };
    };
    const sin = SF ? listOf(SF.params[0]) : null, sout = SF ? listOf(SF.result) : null;
    // Its second input is the rate it plays at, samples a second (L269).
    const mono = !!(SF && IN && sin && sout && SF.params[1] === "f64" && fname.has(SF.key));
    // In stereo (L270, C269): each block a pair of lists, left and right.
    const SF2 = ls >= 0 ? (A.cases[ls].fields[1].t as FType) : null;
    // The pair is a record, a struct by value.
    const pairOf = (t: LType) => {
      if (!isRecord(t) || t.mutable || t.fields.length !== 2) return null;
      const l = listOf(t.fields[0].t), r = listOf(t.fields[1].t);
      return l && r ? { name: ty(t), l, r } : null;
    };
    const pin = SF2 ? pairOf(SF2.params[0]) : null, pout = SF2 ? pairOf(SF2.result) : null;
    const stereo = !!(SF2 && IN && pin && pout && SF2.params[1] === "f64" && fname.has(SF2.key));
    const sound = mono || stereo;
    // A `listening while(on)` beside a listen (I336): its cell read after
    // each event, the sound started or stopped to match.
    const lw = ci(A, "std.attribute.listening while"), CT = lw >= 0 ? A.cases[lw].fields[0].t : null;
    const RF = CT && isRecord(CT) && CT.mutable && sname.has(CT.key) ? (CT.fields[0].t as FType) : null;
    const follow = !!(sound && RF && typeof RF === "object" && "params" in RF && RF.params.length === 0 && fname.has(RF.key));
    // A canvas's paint (G2): its function's marks, each as numbers and
    // texts the host reads (ters_host's marks).
    const pa = ci(A, "std.attribute.paint"), MF = pa >= 0 ? (A.cases[pa].fields[0].t as FType) : null;
    const LM = MF && fname.has(MF.key) && isData(MF.result) ? (MF.result as DType) : null;
    const lm = LM && LM.cases.length === 2 ? consOf(LM) : null;
    const M = lm && lm.head >= 0 ? (LM!.cases[lm.c].fields[lm.head].t as DType) : null;
    // A canvas's frame (G29f1, GPU-DESKTOP.md): its render function's
    // passes, each draw as its site's words, told to the host, which draws
    // them on the GPU.
    const re = ci(A, "std.attribute.render"), RDF = re >= 0 ? (A.cases[re].fields[0].t as FType) : null;
    const FRM = RDF && fname.has(RDF.key) && isRecord(RDF.result) ? RDF.result : null;
    const LPS = FRM && isData(FRM.fields[0].t) ? (FRM.fields[0].t as DType) : null;
    const lps = LPS && LPS.cases.length === 2 ? consOf(LPS) : null;
    const PS = lps && lps.head >= 0 ? (LPS!.cases[lps.c].fields[lps.head].t as DType) : null;
    const render = !!(PS && isData(PS) && ci(PS, "std.pass.pass") >= 0) && drawsUsed.size > 0;
    const renderC = () => {
      const pc = ci(PS!, "std.pass.pass"), cc = ci(PS!, "std.pass.copy"), fs = PS!.cases[pc].fields;
      const T = fs[0].t as DType, tex = ci(T, "std.target.texture"), LD = fs[3].t as DType, ld = consOf(LD);
      const int = (x: string, t: LType) => (t === "int" ? `(int)(LAB_IS_SMALL(${x}) ? LAB_VAL(${x}) : 0)` : `(int)(${x})`);
      return `static void ters_render(ters_m *m, ters_attr *a) {
  if (!ters_h->frame) return;
  lab_cell *f = a->f;
  lab_dup(f);
  ters_rsave s; ters_rd_begin(&s);
  ${ty(FRM!)} fr = ${call(RDF!, "f")};
  ters_rd_end(&s, &a->r);
  if (lab_st) { if (lab_st == 2) { fwrite(LAB_TB(lab_reason), 1, LAB_TN(lab_reason), stderr); fputc('\\n', stderr); } lab_st = 0; return; }
  lab_cell *l = ${FRM!.mutable ? `((${sname.get(FRM!.key)} *)fr)->f0` : "fr.f0"};
  size_t np = 0, nd = 0;
  for (lab_cell *x = l; x->tag == ${lps!.c}; x = ${field(LPS!, lps!.c, lps!.rest, "x")}) { lab_cell *p = ${field(LPS!, lps!.c, lps!.head, "x")}; np++; if (p->tag == ${pc}) for (lab_cell *y = ${field(PS!, pc, 3, "p")}; y->tag == ${ld.c}; y = ${field(LD, ld.c, ld.rest, "y")}) nd++; }
  ters_pass *ps = calloc(np + 1, sizeof *ps); ters_drawn *ds = calloc(nd + 1, sizeof *ds);
  if (!ps || !ds) lab_oom();
  size_t i = 0, k = 0;
  for (lab_cell *x = l; x->tag == ${lps!.c}; x = ${field(LPS!, lps!.c, lps!.rest, "x")}, i++) {
    lab_cell *p = ${field(LPS!, lps!.c, lps!.head, "x")};
    ${cc >= 0 ? `if (p->tag == ${cc}) { ps[i].copy = 1; continue; }` : ""}
    lab_cell *t = ${field(PS!, pc, 0, "p")}, *c = ${field(PS!, pc, 1, "p")};
    ${tex >= 0 ? `if (t->tag == ${tex}) { lab_cell *nm = ${field(T, tex, 0, "t")}; ps[i].target = (const char *)LAB_TB(nm); ps[i].tn = LAB_TN(nm); ps[i].width = ${int(field(T, tex, 1, "t"), T.cases[tex].fields[1].t)}; ps[i].height = ${int(field(T, tex, 2, "t"), T.cases[tex].fields[2].t)}; }` : ""}
    ps[i].clear = (const char *)LAB_TB(c); ps[i].cn = LAB_TN(c); ps[i].depth = ${field(PS!, pc, 2, "p")} != 0;
    ps[i].draws = ds + k;
    for (lab_cell *y = ${field(PS!, pc, 3, "p")}; y->tag == ${ld.c}; y = ${field(LD, ld.c, ld.rest, "y")}) {
      lab_draw *d = (lab_draw *)${field(LD, ld.c, ld.head, "y")};
      ters_drawn *o = &ds[k++];
      o->site = d->site; o->s = &ters_draw_sites[d->site]; o->n = d->n; o->caps = d->w; o->instances = d->w + d->nu;
      o->corners = d->mesh->w; o->ncorners = d->mesh->nc; o->triangles = d->mesh->w + (size_t)d->mesh->nc * (size_t)ters_draw_sites[d->site].corner; o->ntriangles = d->mesh->nt; o->mesh = d->mesh->gen;
      ps[i].n++;
    }
  }
  ters_h->frame(ters_h->ctx, m->view, ps, np);
  free(ps); free(ds);
  ${drop(FRM!, "fr")}
}
`;
    };
    const MARKS = ["std.mark.disk", "std.mark.rectangle", "std.mark.segment", "std.mark.writing"];
    const paint = !!(M && typeof M === "object" && "cases" in M && MARKS.every((v) => ci(M, v) >= 0));
    // Each mark as kind (0 disk, 1 rectangle, 2 segment, 3 writing), its
    // numbers in the order written, then where its colour and its text
    // are in the texts (offset, length).
    const markC = () => !paint ? "" : MARKS.map((v, k) => {
      const c = ci(M!, v), fs = M!.cases[c].fields;
      const nums: string[] = [], texts: string[] = [];
      fs.forEach((f, j) => { if (f.t === "f64") nums.push(field(M!, c, j, "mk")); else if (f.t === "text") texts.push(field(M!, c, j, "mk")); });
      if (nums.length + texts.length !== fs.length) return "";
      // writing's text comes before its colour.
      const colour = texts[texts.length - 1], text = texts.length > 1 ? texts[0] : null;
      return `if (mk->tag == ${c}) { w[0] = ${k}; ${nums.map((x, i) => `w[${1 + i}] = ${x};`).join(" ")} ters_mk_text(w + 7, ${colour});${text ? ` ters_mk_text(w + 9, ${text});` : ""} }`;
    }).filter(Boolean).join("\n    else ");
    const mic = sound ? ci(IN!, "std.input.microphone") : -1, rec = sound ? ci(IN!, "std.input.recording") : -1;
    // A handler that asks for a permission waits for the person's answer
    // (L236b), as a browser page's does: it runs on a fiber of its own,
    // which parks where it asks; the page shows what it wrote so far, and
    // when the person answers (ters_page_permission) it goes on from
    // there. The screen is asked from the page's own stack, not the
    // fiber's (Android's Java checks its stack). An event while a handler
    // is parked runs at once, and its own asks can't wait: no, unless
    // already known.
    // So does one that offers a file or asks for one (L271c): the screen
    // asks the person where, or which.
    const waits = rts.has("world.askPermission") || rts.has("world.offerFile") || rts.has("world.askForFile");
    if (waits) rts.add("fibers");
    const PARKED_C = `#include <string.h>
static lab__ctx ters_ev_back, ters_ev_at, ters_ev_ctx;
static void *ters_ev_stack;
// in: on the fiber; asking: parked to ask for what; parked: waiting for
// the person; said: their answer; ok: whether the handler finished well.
static int ters_ev_in, ters_ev_asking, ters_ev_parked, ters_ev_said, ters_ev_ok;
static char *ters_ev_what; static size_t ters_ev_wn;
static lab_cell *ters_ev_f; static ${ty(E)} ters_ev_e;
static void ters_ev_body(void) {
  ters_ev_ok = ters_ev_run(ters_ev_f, ters_ev_e);
  ters_ev_asking = 0;
  LAB_CSET(&ters_ev_back);
}
static int ters_ask(const char *what, size_t n) {
  if (!ters_asker) return 1;
  if (!ters_ev_in) { ters_asked = 1; if (ters_ev_parked) return 0; int r = ters_asker(what, n); return r < 0 ? 0 : r; }
  free(ters_ev_what);
  ters_ev_what = malloc(n + 1);
  if (!ters_ev_what) lab_oom();
  memcpy(ters_ev_what, what, n); ters_ev_what[n] = 0; ters_ev_wn = n;
  ters_ev_asking = 1;
  LAB_CSWAP(&ters_ev_at, &ters_ev_back);
  return ters_ev_said;
}
// fn(arg) on the page's own stack, from the fiber too, which waits for it
// (C313): an app's Java a handler's files ask checks its stack.
#define TERS_ON_PAGE 1
static void (*ters_ev_call)(void *); static void *ters_ev_arg;
static void ters_on_page(void (*fn)(void *), void *arg) {
  if (!ters_ev_in) { fn(arg); return; }
  ters_ev_call = fn; ters_ev_arg = arg;
  LAB_CSWAP(&ters_ev_at, &ters_ev_back);
}
// Into the fiber (where the handler starts or waits) until it finishes or
// waits for the person. Whether the handler finished well (a wait: 1).
static int ters_ev_go(lab__ctx *to) {
  for (;;) {
    ters_ev_in = 1;
    LAB_CSWAP(&ters_ev_back, to);
    while (ters_ev_call) {
      void (*fn)(void *) = ters_ev_call;
      ters_ev_call = 0; ters_ev_in = 0;
      fn(ters_ev_arg);
      ters_ev_in = 1;
      LAB_CSWAP(&ters_ev_back, &ters_ev_at);
    }
    ters_ev_in = 0;
    if (!ters_ev_asking) return ters_ev_ok;
    int r = ters_asker(ters_ev_what, ters_ev_wn);
    if (r < 0) { ters_ev_parked = 1; return 1; }
    ters_ev_said = r; to = &ters_ev_at;
  }
}
static int ters_ev_start(void) {
  if (!ters_ev_stack && !(ters_ev_stack = malloc(LAB_FIBER_STACK))) lab_oom();
  LAB_CMAKE(&ters_ev_ctx, ters_ev_body, ters_ev_stack, LAB_FIBER_STACK);
  return ters_ev_go(&ters_ev_ctx);
}
// The person answered what a parked handler asked: 1 yes, 0 no. It goes
// on, and the page shows what changed. 0 when the handler stopped.
static int ters__page_permission(int yes) {
  if (!ters_ev_parked) return 1;
  ters_ev_parked = 0; ters_ev_said = yes;
  return ters_shown(ters_ev_go(&ters_ev_at));
}`;
    const call = (f: FType, c: string, xs: string[] = []) => `((${fname.get(f.key)})((lab_closure *)${c})->code)(${[c, ...xs].join(", ")})`;
    const field = (t: DType, c: number, j: number, v: string) => `((${cname(t, c)} *)${v})->f${j}`;
    return `// The page (C199b): main's Html on a view host.
${drawsUsed.size ? "" : "typedef struct { const char *wgsl; int caps, instance, corner, colour; } ters_draw_site;\n"}typedef struct ters_drawn { int site; const ters_draw_site *s; uint32_t n; const uint32_t *caps, *instances, *corners, *triangles; uint32_t ncorners, ntriangles, mesh; } ters_drawn;
typedef struct ters_pass { int copy; const char *target; size_t tn; int width, height; const char *clear; size_t cn; int depth; const ters_drawn *draws; size_t n; } ters_pass;
typedef struct ters_host {
  void *ctx;
  void *(*element)(void *ctx, const char *tag, size_t n);
  void *(*text)(void *ctx, const char *s, size_t n);
  void (*set_text)(void *ctx, void *node, const char *s, size_t n);
  void (*set_attribute)(void *ctx, void *el, const char *name, size_t nn, const char *value, size_t vn);
  void (*remove_attribute)(void *ctx, void *el, const char *name, size_t nn);
  void (*append)(void *ctx, void *parent, void *kid);
  void (*clear)(void *ctx, void *el);
  void (*listen)(void *ctx, void *el, const char *event, size_t n, int handler);
  void (*gone)(void *ctx, void *node);
  // A part ran again after a cell it read was written, and drew into the
  // same elements (ters_lay): to a browser, which mounts such a part's
  // elements again, they are new, and their animations start again
  // (c-layout.ts). May be null.
  void (*renew)(void *ctx, void *el);
  // A page's sound (C217): sound n's speaker opened (on 1) or closed (on
  // 0), from the microphone (mic 1), the recording at address, or nothing
  // (mic 0 and no address: its blocks come in silent, L268). The rate
  // it plays at, or 0 when it can't (ters_sound_say says why). Its audio
  // thread then asks ters_sound_play for samples. May be null: no sound.
  double (*sound)(void *ctx, int n, int on, int mic, const char *address, size_t an);
  // A canvas's marks, painted again (G2): n marks, 11 numbers each, kind
  // (0 disk, 1 rectangle, 2 segment, 3 writing), its numbers as written
  // (disk x y radius, rectangle x y width height, segment x y to-x to-y
  // width, writing x y size; the rest 0), then its colour and its text as
  // offsets and lengths in texts. May be null: canvases stay blank.
  void (*marks)(void *ctx, void *el, const double *m, size_t n, const char *texts, size_t tn);
  // A canvas's frame (G29f1, GPU-DESKTOP.md): its passes in order, each
  // into the canvas (target 0) or a texture by its name, cleared to a CSS
  // colour, with a depth buffer or not, and its draws: each one's site
  // in ters_draw_sites, its instances' count and its words (the captures,
  // then the instances, each a 4-byte word), its mesh's corners and
  // triangles, and the mesh's number, which changes when the mesh does.
  // A copy pass isn't drawn yet. The words are the page's only during the
  // call. May be null: canvases stay blank.
  void (*frame)(void *ctx, void *el, const ters_pass *p, size_t n);
} ters_host;
// The page is the screen's thread's, and the audio thread's while it
// plays a block (C217): each comes in through this lock, which one
// thread may take again inside (an event run from ters_ui_pointer).
#include <pthread.h>
static pthread_mutex_t ters_mu = PTHREAD_MUTEX_INITIALIZER;
static _Thread_local int ters_mu_depth;
void ters_page_lock(void) { if (!ters_mu_depth++) pthread_mutex_lock(&ters_mu); }
void ters_page_unlock(void) { if (!--ters_mu_depth) pthread_mutex_unlock(&ters_mu); }
void *ters_page_start(ters_host *h);
int ters_page_event(int n, const char *value, size_t vn, const char *key, size_t kn, double x, double y, double seconds);
void ters_page_held(int held);
int ters_page_clock(void);
int ters_page_frame(void);
int ters_page_permission(int yes);
// The folder the person picked for the page's files (L284, C318), on a
// desktop: a path that isn't absolute is in it from now on.
void ters_page_files(const char *dir);
// The file the person chose for what the page asked last (L271c: "offer
// file:" and a name, where to keep it; "ask for file:" and kinds, which
// to read), told before the answer's yes.
void ters_page_chosen(const char *path);
// The app left (a phone's pause): with TERS_LOG set, its log is a whole
// file from here, in case the app is stopped without exiting (L280d).
void ters_page_log_mark(void);
static ters_host *ters_h;
// Run after the page changed (c-layout.ts lays it out again).
static void (*ters_after)(void);
// A screen's own animations (c-layout.ts tl_moving): 0, whether any runs;
// 1, move them on to now, telling their ends. Whether any still runs.
static int (*ters_moving)(int);
// What was drawn: an element (its tag, attributes and children), a text,
// or a part (what it drew). A property keeps what it showed (null: none);
// an event keeps its handler's number.
// What one of the page's functions read when it last ran (C300): the
// cells, and whether it read the clock or asked the person (always: it
// runs again each time). It runs again only when one of those cells was
// written since, as html.ts's watchers do.
typedef struct ters_rd { void **rd; int n, always; } ters_rd;
typedef struct ters_attr { int kind; lab_cell *name, *f, *shown; int handler; ters_rd r; } ters_attr;
// up and at: the element it is drawn in and its place there, for an
// event's path in the run's log (L280d).
typedef struct ters_m { int kind, svg; void *view; lab_cell *tag, *f, *shown; int na, nk; ters_attr *attrs; struct ters_m **kids, *part, *up; int at; ters_rd r; } ters_m;
// Whether a view's function read the clock (ters_no_clock: the program
// never does), and whether what the page shows did; whether one asked the
// person outside a handler, so it runs again to see the answer.
static int ters_no_clock, ters_clock, ters_asked;
// A function's reads noted while it runs, apart from those of the one
// that runs it (ters_rd_begin, run, ters_rd_end).
typedef struct ters_rsave { void **rd; int nrd, crd, rding, clock, asked; } ters_rsave;
static void ters_rd_begin(ters_rsave *s) {
  *s = (ters_rsave){ lab_rd, lab_nrd, lab_crd, lab_rding, ${rts.has("world.now") ? "lab_now_read" : "ters_no_clock"}, ters_asked };
  lab_rd = 0; lab_nrd = lab_crd = 0; lab_rding = 1; ${rts.has("world.now") ? "lab_now_read" : "ters_no_clock"} = 0; ters_asked = 0;
}
static void ters_rd_end(ters_rsave *s, ters_rd *r) {
  free(r->rd); r->rd = lab_rd; r->n = lab_nrd; r->always = ${rts.has("world.now") ? "lab_now_read" : "ters_no_clock"} || ters_asked;
  lab_rd = s->rd; lab_nrd = s->nrd; lab_crd = s->crd; lab_rding = s->rding;
  ${rts.has("world.now") ? "lab_now_read" : "ters_no_clock"} |= s->clock; ters_asked |= s->asked;
}
// Whether a cell it read was written since it ran.
static int ters_stale(const ters_rd *r) {
  if (r->always) return 1;
  for (int j = 0; j < r->n; j++) for (int k = 0; k < lab_nwr; k++) if (r->rd[j] == lab_wr[k]) return 1;
  return 0;
}
// Whether what is mounted now is inside an svg element: a part there is an
// SVG group, as html.ts makes it, not a lab-part.
static int ters_svg;
// How many parts are being drawn now: a listen inside one doesn't play.
static int ters_parts;
static lab_cell **ters_handlers;
static int ters_nh, ters_ch;
static ters_m *ters_root;
static int ters_same(lab_cell *a, lab_cell *b) { return a && b && LAB_TN(a) == LAB_TN(b) && !memcmp(LAB_TB(a), LAB_TB(b), LAB_TN(a)); }
// A view's function run: its text, or null with no answer (an abort says
// why on stderr).
static lab_cell *ters_view(lab_cell *f, ters_rd *rd) {
  lab_dup(f);
  ters_rsave s; ters_rd_begin(&s);
  lab_log_quiet++;
  lab_cell *r = ${call(VF, "f")};
  lab_log_quiet--;
  ters_rd_end(&s, rd);
  if (lab_st) { if (lab_st == 2) { fwrite(LAB_TB(lab_reason), 1, LAB_TN(lab_reason), stderr); fputc('\\n', stderr); } lab_st = 0; return 0; }
  return r;
}
${paint ? `// A canvas's marks (G2): its paint function run and its list told to
// the host, which draws them.
static double *ters_mk; static size_t ters_mkc;
static char *ters_mkt; static size_t ters_mktn, ters_mktc;
static void ters_mk_text(double *at, lab_cell *t) {
  size_t n = LAB_TN(t);
  if (ters_mktn + n > ters_mktc) { ters_mktc = (ters_mktn + n) * 2 + 256; ters_mkt = realloc(ters_mkt, ters_mktc); if (!ters_mkt) lab_oom(); }
  memcpy(ters_mkt + ters_mktn, LAB_TB(t), n);
  at[0] = (double)ters_mktn; at[1] = (double)n;
  ters_mktn += n;
}
static void ters_paint(ters_m *m, ters_attr *a) {
  if (!ters_h->marks) return;
  lab_cell *f = a->f;
  lab_dup(f);
  ters_rsave s; ters_rd_begin(&s);
  lab_cell *l = ${call(MF!, "f")};
  ters_rd_end(&s, &a->r);
  if (lab_st) { if (lab_st == 2) { fwrite(LAB_TB(lab_reason), 1, LAB_TN(lab_reason), stderr); fputc('\\n', stderr); } lab_st = 0; return; }
  size_t n = 0; ters_mktn = 0;
  for (lab_cell *x = l; x->tag == ${lm!.c}; x = ${field(LM!, lm!.c, lm!.rest, "x")}, n++) {
    if ((n + 1) * 11 > ters_mkc) { ters_mkc = (n + 1) * 22 + 1024; ters_mk = realloc(ters_mk, sizeof *ters_mk * ters_mkc); if (!ters_mk) lab_oom(); }
    lab_cell *mk = ${field(LM!, lm!.c, lm!.head, "x")};
    double *w = ters_mk + n * 11;
    memset(w, 0, sizeof *w * 11);
    ${markC()}
  }
  ters_h->marks(ters_h->ctx, m->view, ters_mk, n, ters_mkt, ters_mktn);
  lab_drop(l);
}
` : ""}${render ? renderC() : ""}static int ters_handler(lab_cell *f) {
  if (ters_nh == ters_ch) { ters_ch = ters_ch ? 2 * ters_ch : 16; ters_handlers = realloc(ters_handlers, sizeof *ters_handlers * (size_t)ters_ch); }
  lab_dup(f);
  ters_handlers[ters_nh] = f;
  return ters_nh++;
}
${sound ? `// A page's sound (C217, AUDIO.md): each listen main put on an element
// (not inside a part, as in a browser), with its input and block function.
// A tap on the element starts it and another stops it: the screen
// (ters_host's sound) opens the speaker, and the microphone or not, and
// its audio thread asks ters_sound_play for samples. The block function
// runs there on the page's own cells (the knob a handler writes, the
// level the compressor keeps): one heap, which the page's thread and the
// audio thread take in turns (ters_page_lock), where a browser runs main
// again in its worklet and sends the writes across.
#include <string.h>
#define TERS_BLOCK 128
#define TERS_SOUND_H (1 << 24)
typedef struct ters_snd { lab_cell *play, *when; void *view; int mic, on, at, handler, stereo; char *address; size_t an; float in[TERS_BLOCK], out[TERS_BLOCK], in2[TERS_BLOCK], out2[TERS_BLOCK]; float *rec, *rec2; size_t rn, rp; double rate, sq_in, sq_out, sq_by, heard_in, heard_out, heard_by; long counted; int heard; char said[200]; } ters_snd;
static ters_snd *ters_snds;
static int ters_nsnd;
// What went wrong with sound n, once for each reason: on stderr, and on
// its element (data-said, as a browser page's) when on the page's thread.
static void ters_snd_said(ters_snd *s, const char *why, int page) {
  if (!strcmp(s->said, why)) return;
  snprintf(s->said, sizeof s->said, "%s", why);
  fprintf(stderr, "sound: %s\\n", why);
  if (page) ters_h->set_attribute(ters_h->ctx, s->view, "data-said", 9, why, strlen(why));
}
void ters_sound_say(int n, const char *why) {
  ters_page_lock();
  if (n >= 0 && n < ters_nsnd) ters_snd_said(&ters_snds[n], why, 1);
  ters_page_unlock();
}
// The sounds main put on the page.
int ters_sound_count(void) { return ters_nsnd; }
// The platform's sound latency in seconds, as the screen measures it once
// a sound plays (C260b): what my sound latency() answers, and what
// the page shows at the next frame.
static int ters_relatency;
void ters_page_sound_latency(double s) {
  ters_page_lock();
  ${rts.has("world.mySoundLatency") ? "if (s != lab_sound_latency) { lab_sound_latency = s; lab_wrote(&lab_sound_latency); ters_relatency = 1; }" : "(void)s;"}
  ters_page_unlock();
}
// One block: the input as a List Float64 to the block function, and what
// it gives to the speaker. A block that stops, or gives other than 128
// samples, plays silence (and says so once).
${[sin, pin?.l, pin?.r].filter((x, i, xs) => x && xs.findIndex((y) => y?.d === x.d) === i).map((t) => `static lab_cell *ters_snd_list${t!.type}(const float *x) {
  lab_cell *l = (lab_cell *)&${t!.nil};
  for (int k = TERS_BLOCK; k-- > 0;) { ${t!.cons} *c = lab_new(sizeof(${t!.cons}), ${t!.type}, ${t!.tag}); c->f${t!.head} = x[k]; c->f${t!.rest} = l; l = (lab_cell *)c; }
  return l;
}
`).join("")}${[sout, pout?.l, pout?.r].filter((x, i, xs) => x && xs.findIndex((y) => y?.d === x.d) === i).map((t) => `// A block's samples into out: how many it gave.
static int ters_snd_samples${t!.type}(lab_cell *r, float *out) {
  int n = 0;
  for (lab_cell *x = r; x->tag == ${t!.tag}; x = ((${t!.cons} *)x)->f${t!.rest}) { if (n < TERS_BLOCK) out[n] = (float)((${t!.cons} *)x)->f${t!.head}; n++; }
  return n;
}
`).join("")}// A block that stopped or had no answer plays silence, and says so once.
static void ters_snd_stopped(ters_snd *s) {
  char why[200];
  if (lab_st == 2) snprintf(why, sizeof why, "a block stopped, and played silence: %.*s", (int)LAB_TN(lab_reason), (const char *)LAB_TB(lab_reason));
  else snprintf(why, sizeof why, "a block had no answer, and played silence");
  lab_st = 0;
  ters_snd_said(s, why, 0);
  memset(s->out, 0, sizeof s->out); memset(s->out2, 0, sizeof s->out2);
}
static void ters_snd_block(ters_snd *s) {
  lab_dup(s->play);
  int n;
  ${stereo ? `if (s->stereo) {
    // The pair in, and the pair out: its right first, so a short one says.
    ${pin!.name} p = { ters_snd_list${pin!.l.type}(s->in), ters_snd_list${pin!.r.type}(s->in2) };
    ${pout!.name} q = ${call(SF2!, "s->play", ["p", "s->rate"])};
    if (lab_st) { ters_snd_stopped(s); return; }
    int m = ters_snd_samples${pout!.r.type}(q.f1, s->out2);
    n = ters_snd_samples${pout!.l.type}(q.f0, s->out);
    if (m != TERS_BLOCK) n = m;
    ${drop(SF2!.result, "q")}
  } else ` : ""}{
    ${mono ? `lab_cell *r = ${call(SF!, "s->play", ["ters_snd_list" + sin!.type + "(s->in)", "s->rate"])};
    if (lab_st) { ters_snd_stopped(s); return; }
    n = ters_snd_samples${sout!.type}(r, s->out);
    lab_drop(r);` : "n = 0;"}
  }
  if (n != TERS_BLOCK) {
    char why[80];
    snprintf(why, sizeof why, "a block gave %d samples for %d, and played silence", n, TERS_BLOCK);
    ters_snd_said(s, why, 0);
    memset(s->out, 0, sizeof s->out); memset(s->out2, 0, sizeof s->out2);
  }
}
// frames samples of sound n into out (and out2, the right, when given),
// on the screen's audio thread: from in (the microphone's; in2 its
// right, or in again) or the recording, a block behind, as the block
// function plays them 128 at a time. Silence while it's stopped. A sound
// in mono plays the same on both sides; one in stereo plays its left on
// a screen that gives no out2.
static void ters__sound_play(int n, const float *in, const float *in2, float *out, float *out2, int frames) {
  ters_page_lock();
  ters_snd *s = n >= 0 && n < ters_nsnd && ters_snds[n].on ? &ters_snds[n] : 0;
  for (int i = 0; i < frames; i++) {
    if (!s) { out[i] = 0; if (out2) out2[i] = 0; continue; }
    float x = s->mic ? (in ? in[i] : 0) : s->rn ? s->rec[s->rp] : 0;
    float x2 = s->mic ? (in2 ? in2[i] : x) : s->rn && s->rec2 ? s->rec2[s->rp] : x;
    if (!s->mic && s->rn && ++s->rp == s->rn) s->rp = 0;
    // out[i] is what the block function made of the input a block ago,
    // the sample this x takes the place of.
    float was = s->in[s->at];
    s->in[s->at] = x; s->in2[s->at] = x2;
    out[i] = s->out[s->at];
    if (out2) out2[i] = s->stereo ? s->out2[s->at] : out[i];
    s->sq_in += (double)x * x; s->sq_out += (double)out[i] * out[i]; s->sq_by += (double)(out[i] - was) * (out[i] - was);
    if (++s->at == TERS_BLOCK) { ters_snd_block(s); s->at = 0; }
  }
  if (s && s->rate > 0 && (s->counted += frames) >= s->rate) {
    s->heard_in = sqrt(s->sq_in / (double)s->counted); s->heard_out = sqrt(s->sq_out / (double)s->counted); s->heard_by = sqrt(s->sq_by / (double)s->counted);
    s->sq_in = s->sq_out = s->sq_by = 0; s->counted = 0; s->heard = 1;
  }
  ters_page_unlock();
}
void ters_sound_play(int n, const float *in, float *out, int frames) { ters__sound_play(n, in, 0, out, 0, frames); }
void ters_sound_play_stereo(int n, const float *in, const float *in2, float *out, float *out2, int frames) { ters__sound_play(n, in, in2, out, out2, frames); }
// Whether sound n is in stereo: its screen gives it two channels.
int ters_sound_stereo(int n) { ters_page_lock(); int r = n >= 0 && n < ters_nsnd && ters_snds[n].stereo; ters_page_unlock(); return r; }
// How loud sound n's input and output were over the last second it
// played (root mean square), and how much the output differs from its
// input (the root mean square of their difference, 0 when it plays what
// came in), once for each second: 1 when a new one is there.
int ters_sound_heard(int n, double *in, double *out, double *by) {
  ters_page_lock();
  int r = 0;
  if (n >= 0 && n < ters_nsnd && ters_snds[n].heard) { *in = ters_snds[n].heard_in; *out = ters_snds[n].heard_out; *by = ters_snds[n].heard_by; ters_snds[n].heard = 0; r = 1; }
  ters_page_unlock();
  return r;
}
// A recording for sound n, as a WAV file's bytes (PCM of 8 to 32 bits,
// or 32-bit floats), at the rate it plays at: any channels mixed to one,
// or for a sound in stereo its first two left and right.
// 0 when they aren't one (ters_sound_say has said why).
static uint32_t ters_le(const unsigned char *b, int n) { uint32_t x = 0; for (int i = n; i-- > 0;) x = x << 8 | b[i]; return x; }
int ters_sound_recording(int n, const unsigned char *b, size_t len, double rate) {
  ters_page_lock();
  ters_snd *s = n >= 0 && n < ters_nsnd ? &ters_snds[n] : 0;
  int fmt = 0, ch = 0, bits = 0; uint32_t from = 0; const unsigned char *data = 0; size_t dn = 0;
  if (s && len >= 12 && !memcmp(b, "RIFF", 4) && !memcmp(b + 8, "WAVE", 4)) {
    for (size_t at = 12; at + 8 <= len;) {
      size_t sz = ters_le(b + at + 4, 4), body = at + 8;
      if (body + sz > len) sz = len - body;
      if (!memcmp(b + at, "fmt ", 4) && sz >= 16) {
        fmt = (int)ters_le(b + body, 2); ch = (int)ters_le(b + body + 2, 2); from = ters_le(b + body + 4, 4); bits = (int)ters_le(b + body + 14, 2);
        if (fmt == 0xFFFE && sz >= 26) fmt = (int)ters_le(b + body + 24, 2);
      } else if (!memcmp(b + at, "data", 4)) { data = b + body; dn = sz; }
      at = body + sz + (sz & 1);
    }
  }
  int width = bits / 8;
  if (!s || !data || ch < 1 || !from || rate <= 0 || !((fmt == 1 && width >= 1 && width <= 4) || (fmt == 3 && bits == 32))) {
    if (s) ters_snd_said(s, "the recording isn't a WAV file of PCM or 32-bit float samples", 1);
    ters_page_unlock();
    return 0;
  }
  size_t frames = dn / (size_t)(width * ch);
  int two = s->stereo && ch >= 2;
  float *side[2] = { malloc(sizeof(float) * (frames ? frames : 1)), two ? malloc(sizeof(float) * (frames ? frames : 1)) : 0 };
  if (!side[0] || (two && !side[1])) lab_oom();
  for (size_t i = 0; i < frames; i++) {
    double sum = 0;
    for (int c = 0; c < ch; c++) {
      const unsigned char *p = data + (i * (size_t)ch + (size_t)c) * (size_t)width;
      double v;
      if (fmt == 3) { float f; memcpy(&f, p, 4); v = f; }
      else if (width == 1) v = (p[0] - 128) / 128.0;
      else { uint32_t u = ters_le(p, width); int sh = 32 - 8 * width; v = (double)((int32_t)(u << sh) >> sh) / (double)(1u << (8 * width - 1)); }
      if (two && c < 2) side[c][i] = (float)v;
      sum += v;
    }
    if (!two) side[0][i] = (float)(sum / ch);
  }
  // At the rate it plays at, each sample between the two nearest.
  size_t rn = frames ? (size_t)((double)frames * rate / from) : 0;
  float *r[2] = { 0, 0 };
  for (int c = 0; c < 1 + two; c++) {
    const float *x = side[c];
    r[c] = malloc(sizeof(float) * (rn ? rn : 1));
    if (!r[c]) lab_oom();
    for (size_t i = 0; i < rn; i++) { double t = (double)i * from / rate; size_t k = (size_t)t; double w = t - (double)k; r[c][i] = (float)(x[k] * (1 - w) + (k + 1 < frames ? x[k + 1] : x[k]) * w); }
    free(side[c]);
  }
  free(s->rec); free(s->rec2); s->rec = r[0]; s->rec2 = r[1]; s->rn = rn; s->rp = 0;
  ters_page_unlock();
  return 1;
}
// A tap on sound k's element: it starts, or stops.
static void ters_snd_toggle(int k) {
  ters_snd *s = &ters_snds[k];
  if (s->on) {
    s->on = 0;
    if (ters_h->sound) ters_h->sound(ters_h->ctx, k, 0, s->mic, s->address, s->an);
    ters_h->set_attribute(ters_h->ctx, s->view, "data-playing", 12, "false", 5);
    return;
  }
  memset(s->in, 0, sizeof s->in); memset(s->out, 0, sizeof s->out); memset(s->in2, 0, sizeof s->in2); memset(s->out2, 0, sizeof s->out2);
  s->at = 0; s->rp = 0; s->sq_in = s->sq_out = s->sq_by = 0; s->counted = 0; s->heard = 0; s->said[0] = 0;
  ters_h->set_attribute(ters_h->ctx, s->view, "data-said", 9, "", 0);
  s->on = 1;
  double rate = ters_h->sound ? ters_h->sound(ters_h->ctx, k, 1, s->mic, s->address, s->an) : 0;
  if (rate <= 0) {
    s->on = 0;
    if (!s->said[0]) ters_snd_said(s, "this screen plays no sound", 1);
    ters_h->set_attribute(ters_h->ctx, s->view, "data-playing", 12, "false", 5);
    return;
  }
  s->rate = rate;
  ters_h->set_attribute(ters_h->ctx, s->view, "data-playing", 12, "true", 4);
}
// A listen on element m (in stereo or not), its input to and block
// function play: its sound, started by a tap (a click handler of its
// own runs too).
static void ters_snd_add(ters_m *m, lab_cell *to, lab_cell *play, int stereo, lab_cell *when) {
  ters_snds = realloc(ters_snds, sizeof *ters_snds * (size_t)(ters_nsnd + 1));
  if (!ters_snds) lab_oom();
  ters_snd *s = &ters_snds[ters_nsnd];
  memset(s, 0, sizeof *s);
  s->play = play; lab_dup(s->play);
  s->stereo = stereo;
  s->mic = to->tag == ${mic};
  if (to->tag == ${rec}) { lab_cell *t = ${field(IN!, rec, 0, "to")}; s->an = LAB_TN(t); s->address = malloc(s->an + 1); if (!s->address) lab_oom(); memcpy(s->address, LAB_TB(t), s->an); s->address[s->an] = 0; }
  s->view = m->view;
  s->handler = -1;
  // Played while a cell holds true: a tap on it doesn't start or stop it.
  if (when) { s->when = when; lab_dup(when); ters_nsnd++; return; }
  for (int j = 0; j < m->na; j++) if (m->attrs[j].kind == ${on} && LAB_TN(m->attrs[j].name) == 5 && !memcmp(LAB_TB(m->attrs[j].name), "click", 5)) { s->handler = m->attrs[j].handler; break; }
  if (s->handler < 0) ters_h->listen(ters_h->ctx, m->view, "click", 5, TERS_SOUND_H + ters_nsnd);
  ters_nsnd++;
}
${follow ? `// Each sound played while a cell holds true (I336): started or stopped
// to match it, after the handlers that may have written it.
static void ters_snd_follow(void) {
  for (int k = 0; k < ters_nsnd; k++) {
    ters_snd *s = &ters_snds[k];
    if (!s->when) continue;
    lab_cell *g = ((${sname.get((CT as RType).key)} *)s->when)->f0;
    lab_dup(g);
    int want = ${call(RF!, "g")} ? 1 : 0;
    if (lab_st) { lab_st = 0; continue; }
    if (want != (s->on ? 1 : 0)) ters_snd_toggle(k);
  }
}
` : "static void ters_snd_follow(void) {}\n"}
` : ""}static void ters_show(ters_m *m, ters_attr *a) {
  lab_cell *v = ters_view(a->f, &a->r);
  int live = (LAB_TN(a->name) == 5 && !memcmp(LAB_TB(a->name), "value", 5)) || (LAB_TN(a->name) == 7 && !memcmp(LAB_TB(a->name), "checked", 7));
  // None: an attribute is taken off; a field's value or tick stays.
  if (!v) { if (a->shown) { if (!live) ters_h->remove_attribute(ters_h->ctx, m->view, (const char *)LAB_TB(a->name), LAB_TN(a->name)); lab_drop(a->shown); a->shown = 0; } return; }
  if (ters_same(v, a->shown)) { lab_drop(v); return; }
  ters_h->set_attribute(ters_h->ctx, m->view, (const char *)LAB_TB(a->name), LAB_TN(a->name), (const char *)LAB_TB(v), LAB_TN(v));
  if (a->shown) lab_drop(a->shown);
  a->shown = v;
}
static void ters_text(ters_m *m) {
  lab_cell *v = ters_view(m->f, &m->r);
  if (!v) v = lab__text_of("", 0);
  if (ters_same(v, m->shown)) { lab_drop(v); return; }
  ters_h->set_text(ters_h->ctx, m->view, (const char *)LAB_TB(v), LAB_TN(v));
  if (m->shown) lab_drop(m->shown);
  m->shown = v;
}
static ters_m *ters_mount(lab_cell *h);
static void ters_forget(ters_m *m);
static void ters_part(ters_m *m);
// The attributes and children of an element, borrowed.
${sound ? `// The cell of a \`listening while\` among an element's attributes, or 0.
static lab_cell *ters_snd_when(lab_cell *as) {
  ${follow ? `for (lab_cell *x = as; x->tag == ${la.c}; x = ${field(LA, la.c, la.rest, "x")}) { lab_cell *a = ${field(LA, la.c, la.head, "x")}; if (a->tag == ${lw}) return ${field(A, lw, 0, "a")}; }` : "(void)as;"}
  return 0;
}
` : ""}static void ters_fill(ters_m *m, lab_cell *h) {
  lab_cell *as = ${field(H, el, 1, "h")}, *ks = ${field(H, el, 2, "h")};
  for (lab_cell *x = as; x->tag == ${la.c}; x = ${field(LA, la.c, la.rest, "x")}) m->na++;
  for (lab_cell *x = ks; x->tag == ${lh.c}; x = ${field(LH, lh.c, lh.rest, "x")}) m->nk++;
  m->attrs = calloc((size_t)m->na + 1, sizeof *m->attrs);
  m->kids = calloc((size_t)m->nk + 1, sizeof *m->kids);
  int j = 0;
  for (lab_cell *x = as; x->tag == ${la.c}; x = ${field(LA, la.c, la.rest, "x")}, j++) {
    lab_cell *a = ${field(LA, la.c, la.head, "x")};
    ters_attr *t = &m->attrs[j];
    t->kind = a->tag;
    if (a->tag == ${pr}) { t->name = ${field(A, pr, 0, "a")}; t->f = ${field(A, pr, 1, "a")}; lab_dup(t->name); lab_dup(t->f); ters_show(m, t); }
    else if (a->tag == ${on}) { t->name = ${field(A, on, 0, "a")}; lab_dup(t->name); t->handler = ters_handler(${field(A, on, 1, "a")}); ters_h->listen(ters_h->ctx, m->view, (const char *)LAB_TB(t->name), LAB_TN(t->name), t->handler); }
    ${paint ? `else if (a->tag == ${pa}) { t->f = ${field(A, pa, 0, "a")}; lab_dup(t->f); ters_paint(m, t); }` : ""}
    ${render ? `else if (a->tag == ${re}) { t->f = ${field(A, re, 0, "a")}; lab_dup(t->f); ters_render(m, t); }` : ""}
    ${lw >= 0 ? `else if (a->tag == ${lw}) {}` : ""}
    else ${sound ? `if (ters_parts) fputs("a listen inside a part doesn't play: put it where main returns it\\n", stderr);` : `fputs("a page's sound plays only in a browser (ters build-web)\\n", stderr);`}
  }
  ${sound ? `if (!ters_parts) for (lab_cell *x = as; x->tag == ${la.c}; x = ${field(LA, la.c, la.rest, "x")}) { lab_cell *a = ${field(LA, la.c, la.head, "x")};${mono ? ` if (a->tag == ${li}) ters_snd_add(m, ${field(A, li, 0, "a")}, ${field(A, li, 1, "a")}, 0, ters_snd_when(as));` : ""}${stereo ? ` if (a->tag == ${ls}) ters_snd_add(m, ${field(A, ls, 0, "a")}, ${field(A, ls, 1, "a")}, 1, ters_snd_when(as));` : ""} }
  ` : ""}j = 0;
  for (lab_cell *x = ks; x->tag == ${lh.c}; x = ${field(LH, lh.c, lh.rest, "x")}, j++) { m->kids[j] = ters_mount(${field(LH, lh.c, lh.head, "x")}); m->kids[j]->up = m; m->kids[j]->at = j; ters_h->append(ters_h->ctx, m->view, m->kids[j]->view); }
}
static ters_m *ters_mount(lab_cell *h) {
  ters_m *m = calloc(1, sizeof *m);
  m->kind = h->tag;
  if (h->tag == ${el}) {
    m->tag = ${field(H, el, 0, "h")}; lab_dup(m->tag);
    int was = ters_svg;
    if (LAB_TN(m->tag) == 3 && !memcmp(LAB_TB(m->tag), "svg", 3)) ters_svg = 1;
    m->svg = ters_svg;
    m->view = ters_h->element(ters_h->ctx, (const char *)LAB_TB(m->tag), LAB_TN(m->tag));
    ters_fill(m, h);
    ters_svg = was;
  } else if (h->tag == ${tx}) {
    m->f = ${field(H, tx, 0, "h")}; lab_dup(m->f);
    m->view = ters_h->text(ters_h->ctx, "", 0);
    ters_text(m);
  } else {
    m->f = ${field(H, pt, 0, "h")}; lab_dup(m->f);
    m->svg = ters_svg;
    if (m->svg) m->view = ters_h->element(ters_h->ctx, "g", 1);
    else {
      m->view = ters_h->element(ters_h->ctx, "lab-part", 8);
      ters_h->set_attribute(ters_h->ctx, m->view, "style", 5, "display: contents", 17);
    }
    ters_part(m);
  }
  return m;
}
static void ters_forget(ters_m *m) {
  if (!m) return;
  for (int j = 0; j < m->na; j++) { if (m->attrs[j].name) lab_drop(m->attrs[j].name); if (m->attrs[j].f) lab_drop(m->attrs[j].f); if (m->attrs[j].shown) lab_drop(m->attrs[j].shown); if (m->attrs[j].kind == ${on}) { lab_drop(ters_handlers[m->attrs[j].handler]); ters_handlers[m->attrs[j].handler] = 0; } }
  for (int j = 0; j < m->nk; j++) ters_forget(m->kids[j]);
  ters_forget(m->part);
  for (int j = 0; j < m->na; j++) free(m->attrs[j].r.rd);
  free(m->r.rd);
  if (m->tag) lab_drop(m->tag);
  if (m->f) lab_drop(m->f);
  if (m->shown) lab_drop(m->shown);
  ters_h->gone(ters_h->ctx, m->view);
  free(m->attrs); free(m->kids); free(m);
}
// Whether drawn m can take h's place: the same kind, and for an element
// the same tag, attributes (kinds and names) and number of children, each
// of which can too.
static int ters_fits(ters_m *m, lab_cell *h) {
  if (m->kind != (int)h->tag) return 0;
  if (h->tag != ${el}) return 1;
  if (!ters_same(m->tag, ${field(H, el, 0, "h")})) return 0;
  int j = 0;
  for (lab_cell *x = ${field(H, el, 1, "h")}; x->tag == ${la.c}; x = ${field(LA, la.c, la.rest, "x")}, j++) {
    lab_cell *a = ${field(LA, la.c, la.head, "x")};
    if (j >= m->na || m->attrs[j].kind != (int)a->tag) return 0;
    if (a->tag == ${pr} ? !ters_same(m->attrs[j].name, ${field(A, pr, 0, "a")}) : a->tag == ${on} ? !ters_same(m->attrs[j].name, ${field(A, on, 0, "a")}) : ${paint || render ? [paint ? `a->tag != ${pa}` : "", render ? `a->tag != ${re}` : ""].filter(Boolean).join(" && ") : "1"}) return 0;
  }
  if (j != m->na) return 0;
  j = 0;
  for (lab_cell *x = ${field(H, el, 2, "h")}; x->tag == ${lh.c}; x = ${field(LH, lh.c, lh.rest, "x")}, j++) if (j >= m->nk || !ters_fits(m->kids[j], ${field(LH, lh.c, lh.head, "x")})) return 0;
  return j == m->nk;
}
// h laid over m, which fits it: its functions take the old ones' places.
static void ters_lay(ters_m *m, lab_cell *h) {
  if (h->tag == ${el}) {
    int j = 0;
    for (lab_cell *x = ${field(H, el, 1, "h")}; x->tag == ${la.c}; x = ${field(LA, la.c, la.rest, "x")}, j++) {
      lab_cell *a = ${field(LA, la.c, la.head, "x")};
      if (a->tag == ${pr}) { lab_cell *f = ${field(A, pr, 1, "a")}; lab_dup(f); lab_drop(m->attrs[j].f); m->attrs[j].f = f; ters_show(m, &m->attrs[j]); }
      else if (a->tag == ${on}) { lab_cell *f = ${field(A, on, 1, "a")}; lab_dup(f); lab_drop(ters_handlers[m->attrs[j].handler]); ters_handlers[m->attrs[j].handler] = f; }
      ${paint ? `else if (a->tag == ${pa}) { lab_cell *f = ${field(A, pa, 0, "a")}; lab_dup(f); lab_drop(m->attrs[j].f); m->attrs[j].f = f; ters_paint(m, &m->attrs[j]); }` : ""}
      ${render ? `else if (a->tag == ${re}) { lab_cell *f = ${field(A, re, 0, "a")}; lab_dup(f); lab_drop(m->attrs[j].f); m->attrs[j].f = f; ters_render(m, &m->attrs[j]); }` : ""}
    }
    j = 0;
    for (lab_cell *x = ${field(H, el, 2, "h")}; x->tag == ${lh.c}; x = ${field(LH, lh.c, lh.rest, "x")}, j++) ters_lay(m->kids[j], ${field(LH, lh.c, lh.head, "x")});
  } else {
    lab_cell *f = h->tag == ${tx} ? ${field(H, tx, 0, "h")} : ${field(H, pt, 0, "h")};
    lab_dup(f); lab_drop(m->f); m->f = f;
    if (h->tag == ${tx}) ters_text(m); else ters_part(m);
  }
}
// Each element of a part that drew something else, told it is new.
static void ters_renew(ters_m *m) {
  if (!m) return;
  if (m->kind == ${el}) { ters_h->renew(ters_h->ctx, m->view); for (int j = 0; j < m->nk; j++) ters_renew(m->kids[j]); }
  else if (m->kind == ${pt}) ters_renew(m->part);
}
static void ters_part(ters_m *m) {
  ters_parts++;
  lab_dup(m->f);
  // Whether a cell it read last time was written since, and what it reads
  // now (its own reads: a part inside notes its own).
  int stale = 0;
  for (int j = 0; j < m->r.n && !stale; j++) for (int k = 0; k < lab_nwr; k++) if (m->r.rd[j] == lab_wr[k]) { stale = 1; break; }
  ters_rsave s; ters_rd_begin(&s);
  lab_cell *h = ${call(PF, "m->f")};
  ters_rd_end(&s, &m->r);
  if (lab_st) { if (lab_st == 2) { fwrite(LAB_TB(lab_reason), 1, LAB_TN(lab_reason), stderr); fputc('\\n', stderr); } lab_st = 0; ters_forget(m->part); m->part = 0; ters_h->clear(ters_h->ctx, m->view); ters_parts--; return; }
  if (m->part && ters_fits(m->part, h)) { ters_lay(m->part, h); if (stale && ters_h->renew) ters_renew(m->part); }
  else { ters_forget(m->part); ters_h->clear(ters_h->ctx, m->view); int was = ters_svg; ters_svg = m->svg; m->part = ters_mount(h); m->part->up = m; m->part->at = 0; ters_svg = was; ters_h->append(ters_h->ctx, m->view, m->part->view); }
  lab_drop(h);
  ters_parts--;
}
// What is shown run again where a cell it read was written (C300), or
// it reads the clock.
static void ters_refresh(ters_m *m) {
  if (m->kind == ${tx}) { if (ters_stale(&m->r)) ters_text(m); return; }
  if (m->kind == ${pt}) { if (ters_stale(&m->r)) ters_part(m); else if (m->part) ters_refresh(m->part); return; }
  for (int j = 0; j < m->na; j++) if (!ters_stale(&m->attrs[j].r)) continue; else if (m->attrs[j].kind == ${pr}) ters_show(m, &m->attrs[j]);${paint ? ` else if (m->attrs[j].kind == ${pa}) ters_paint(m, &m->attrs[j]);` : ""}${render ? ` else if (m->attrs[j].kind == ${re}) ters_render(m, &m->attrs[j]);` : ""}
  for (int j = 0; j < m->nk; j++) ters_refresh(m->kids[j]);
}
${waits ? "static int ters_ask(const char *what, size_t n);\n" : ""}// main's page on host h: its root's view, or null when main has no answer.
static void *ters__page_start(ters_host *h) {
  ters_h = h;
  ${waits ? "lab_ask = ters_ask;\n  " : ""}${rts.has("world.now") ? "lab_now_read" : "ters_no_clock"} = 0;
  lab_cell *html = ${names.get(i)}();
  if (lab_st) { if (lab_st == 2) { fwrite(LAB_TB(lab_reason), 1, LAB_TN(lab_reason), stderr); fputc('\\n', stderr); } lab_st = 0; return 0; }
  ters_root = ters_mount(html);
  lab_drop(html);
  ters_clock = ${rts.has("world.now") ? "lab_now_read" : "ters_no_clock"};
  return ters_root->view;
}
// The person's answer to a permission asked (L236b): 1 yes, 0 no, -1
// not yet (the screen asks and answers later, by ters_page_permission).
// Null: the screen asks nothing, and the answer is yes.
static int (*ters_asker)(const char *what, size_t n);
static int ters_ev_run(lab_cell *f, ${ty(E)} e) {
  ${ty(EF.result)} r = ${call(EF, "f", ["e"])};
  (void)r;
  if (lab_st) { if (lab_st == 2) { fwrite(LAB_TB(lab_reason), 1, LAB_TN(lab_reason), stderr); fputc('\\n', stderr); } lab_st = 0; return 0; }
  return 1;
}
// The page shows what changed.
static int ters_shown(int ok) {
  ${sound ? "ters_snd_follow();" : ""}
  ${rts.has("world.now") ? "lab_now_read" : "ters_no_clock"} = 0;
  ters_refresh(ters_root);
  lab_nwr = 0;
  ters_clock = ${rts.has("world.now") ? "lab_now_read" : "ters_no_clock"};
  if (ters_after) ters_after();
  return ok;
}
${waits ? PARKED_C : "static int ters__page_permission(int yes) { (void)yes; return 1; }"}
// The keys held as events come (C312): Ctrl 1, Shift 2, Alt 4, Meta
// (Cmd) 8, as the screen last said (html.ts Given).
static int ters_held;
// An event given to handler n: what was typed or chosen, the key, where
// the pointer is, the seconds since the frame before and the keys held.
// Then the page shows what changed. 0 when the handler stopped (an abort).
// The element handler n is on, and the event it listens for (a DFS from
// the root: only while a log is kept).
static ters_m *ters_handler_at(ters_m *m, int n, lab_cell **name) {
  if (!m) return 0;
  for (int j = 0; j < m->na; j++) if (m->attrs[j].kind == ${on} && m->attrs[j].handler == n) { *name = m->attrs[j].name; return m; }
  for (int j = 0; j < m->nk; j++) { ters_m *r = ters_handler_at(m->kids[j], n, name); if (r) return r; }
  return ters_handler_at(m->part, n, name);
}
static void ters_log_event(int n, const char *value, size_t vn, const char *key, size_t kn, double x, double y, double seconds) {
  lab_cell *name = 0;
  ters_m *m = ters_handler_at(ters_root, n, &name);
  if (!m) return;
  int np = 0;
  for (ters_m *u = m; u->up; u = u->up) np++;
  int *path = malloc(sizeof *path * (size_t)(np + 1)), k = np;
  if (!path) lab_oom();
  for (ters_m *u = m; u->up; u = u->up) path[--k] = u->at;
  lab__log_event((const char *)LAB_TB(name), LAB_TN(name), value, vn, key, kn, x, y, seconds, path, np, ters_held);
  free(path);
}
static int ters__page_event(int n, const char *value, size_t vn, const char *key, size_t kn, double x, double y, double seconds) {
  ${sound ? `if (n >= TERS_SOUND_H && n < TERS_SOUND_H + ters_nsnd) { ters_snd_toggle(n - TERS_SOUND_H); return ters_shown(1); }
  for (int k = 0; k < ters_nsnd; k++) if (ters_snds[k].handler == n && n >= 0) ters_snd_toggle(k);
  ` : ""}if (n < 0 || n >= ters_nh || !ters_handlers[n]) return 1;
  if (lab__log_on()) ters_log_event(n, value, vn, key, kn, x, y, seconds);
  lab_cell *f = ters_handlers[n];
  lab_dup(f);
  ${ty(E)} e = { lab__text_of(value, vn), lab__text_of(key, kn), x, y, seconds, (ters_held & 1) != 0, (ters_held & 2) != 0, (ters_held & 4) != 0, (ters_held & 8) != 0 };
  ${waits ? "if (!ters_ev_parked) { ters_ev_f = f; ters_ev_e = e; return ters_shown(ters_ev_start()); }" : ""}
  return ters_shown(ters_ev_run(f, e));
}
// Whether a sound plays: what its block function writes to the page's
// cells is shown at the next frame (L267), so frames come while it plays.
static int ters_sounding(void) {
  ${sound ? "for (int k = 0; k < ters_nsnd; k++) if (ters_snds[k].on) return 1;" : ""}
  return 0;
}
// Whether what the page shows read the clock, so it runs again each frame.
static int ters__page_clock(void) { return ters_clock || (ters_moving && ters_moving(0)) || ters_sounding(); }
// A frame: what the page shows runs again, if it read the clock or a
// sound wrote a cell it read. Whether it still does.
static int ters__page_frame(void) {
  int moving = ters_moving && ters_moving(0), sounding = ters_sounding();
  if (!ters_clock && !moving && !sounding) return 0;
  if (ters_clock || (sounding && ${sound ? "(lab_nwr || ters_relatency)" : "lab_nwr"})) {
    ${rts.has("world.now") ? "lab_now_read" : "ters_no_clock"} = 0;
    ters_refresh(ters_root);
    lab_nwr = 0;${sound ? " ters_relatency = 0;" : ""}
    ters_clock = ${rts.has("world.now") ? "lab_now_read" : "ters_no_clock"};
    if (ters_after) ters_after();
  }
  if (ters_moving) moving = ters_moving(1);
  return ters_clock || moving || sounding;
}
// Each way in, under the page's lock.
void *ters_page_start(ters_host *h) { ters_page_lock(); void *r = ters__page_start(h); ters_page_unlock(); return r; }
int ters_page_event(int n, const char *value, size_t vn, const char *key, size_t kn, double x, double y, double seconds) { ters_page_lock(); int r = ters__page_event(n, value, vn, key, kn, x, y, seconds); ters_page_unlock(); return r; }
void ters_page_held(int held) { ters_page_lock(); ters_held = held; ters_page_unlock(); }
int ters_page_clock(void) { ters_page_lock(); int r = ters__page_clock(); ters_page_unlock(); return r; }
int ters_page_frame(void) { ters_page_lock(); int r = ters__page_frame(); ters_page_unlock(); return r; }
int ters_page_permission(int yes) { ters_page_lock(); int r = ters__page_permission(yes); ters_page_unlock(); return r; }
void ters_page_log_mark(void) { ters_page_lock(); lab__log_mark(); ters_page_unlock(); }
void ters_page_chosen(const char *path) {
#ifdef LAB_ASKS
  size_t n = strlen(path) + 1;
  char *at = malloc(n);
  if (!at) lab_oom();
  memcpy(at, path, n);
  ters_page_lock(); free(lab_chosen); lab_chosen = at; ters_page_unlock();
#else
  (void)path;
#endif
}
void ters_page_files(const char *dir) {
#ifdef LAB_FILES_AT
  size_t n = strlen(dir) + 1;
  char *at = malloc(n);
  if (!at) lab_oom();
  memcpy(at, dir, n);
  ters_page_lock(); free(lab_files_at); lab_files_at = at; ters_page_unlock();
#else
  (void)dir;
#endif
}
${mode === "headless" ? HEADLESS_C : mode === "ui" ? LAYOUT_C : mode === "ui-headless" ? LAYOUT_C + UI_HEADLESS_C : ""}`;
  }

  function program(def: string): string {
    const i = kept.find((j) => funcs[j].def === def && !funcs[j].inner);
    if (i === undefined) {
      const j = funcs.findIndex((g) => g.def === def && !g.inner);
      throw new Error(`main isn't in C: it ${(j < 0 ? lowered.refused.get(def as never) ?? "isn't lowered" : refused.get(j)!).replace(/^it /, "")}`);
    }
    const f = funcs[i];
    const list = f.params.length ? (f.params[0] as DType) : null;
    const ln = list && (() => { const tag = list.cases.findIndex((c) => c.fields.length > 0); return { cons: cname(list, tag), nil: cname(list, 1 - tag), type: tnum.get(list.key)!, tag, head: list.cases[tag].fields.findIndex((x) => x.t !== list) }; })();
    const code = f.result === "int" ? "lab_code = (int)(LAB_IS_SMALL(r) ? LAB_VAL(r) : (int64_t)LAB_BIG(r)->d[0] * (LAB_BIG(r)->neg ? -1 : 1)); lab_int_drop(r);"
      : f.result === "f64" ? "lab_code = (int)r;" : counted(f.result) ? `${drop(f.result, "r")} lab_code = 0;` : "(void)r; lab_code = 0;";
    return `// The program: main on a thread with room to recurse deeply.
static int lab_argc, lab_code;
static char **lab_argv;
static void *lab_run(void *unused) {
  (void)unused;
${ln ? `  lab_cell *args = &${ln.nil};
  for (int k = lab_argc; k-- > 1;) { ${ln.cons} *c = lab_new(sizeof(${ln.cons}), ${ln.type}, ${ln.tag}); c->f${ln.head} = lab__text_of(lab_argv[k], strlen(lab_argv[k])); c->f${1 - ln.head} = args; args = (lab_cell *)c; }
` : ""}  ${ty(f.result)} r = ${names.get(i)}(${ln ? "args" : ""});
  if (lab_st) {
    fflush(stdout);
    if (lab_st == 2) { fwrite(LAB_TB(lab_reason), 1, LAB_TN(lab_reason), stderr); fputc('\\n', stderr); }
    lab_code = 1;
    return 0;
  }
  ${code}
  return 0;
}
${WIN_START}
int main(int argc, char **argv) {
  pthread_attr_t a;
  pthread_t t;
#ifdef _WIN32
  lab__win_start(&argc, &argv);
#endif
  lab_argc = argc; lab_argv = argv;${notes ? "\n  atexit(lab__nt_out);" : ""}
  pthread_attr_init(&a);
  if (LAB_STACK(&a, sizeof(void *) == 8 ? (size_t)1 << 30 : (size_t)1 << 28) || pthread_create(&t, &a, lab_run, 0)) lab_run(0);
  else pthread_join(t, 0);
  fflush(stdout);
  return lab_code;
}`;
  }

  // neighbours on a grid's `grid found` (C293): each place's neighbours,
  // the places j other than i whose squared differences, added part by
  // part as the definition adds them, are no more than reach squared,
  // in order. The definition's own cells merge 27 lists a place made of
  // big-capable Ints; here, as near.ts does in JavaScript's runtime, the
  // places are sorted by a cell a little wider than reach, each place
  // looks through the cells around its own, and the ones it keeps are
  // sorted. Same lists: two places within reach are at most a cell apart
  // on each part. Places of up to 3 Float64 parts, in an array, the
  // lists Ints in arrays; otherwise as compiled.
  function gridC(f: SFunc, fi: number): { pre: string[]; body: string[] } | null {
    const pa = f.params[0], r = f.result;
    if (f.params.length !== 5 || originalOf(f.def) !== GRID_FOUND || !isArray(pa) || f.params[4] !== "f64" || !isArray(r) || !isArray(r.item) || r.item.item !== "int") return null;
    const pt = pa.item, D = pt === "f64" ? 1 : isRecord(pt) && !pt.mutable && pt.fields.length <= 3 && pt.fields.every((x) => x.t === "f64") ? pt.fields.length : 0;
    if (!D || !aname.has(pa.key) || !aname.has(r.key) || !aname.has(r.item.key)) return null;
    const P = pa.index, O = r.index, I = r.item.index, OB = aname.get(r.key)!.buf, IB = aname.get(r.item.key)!.buf;
    arrayFns.add(`array.getb.a${P}`).add(`array.lengthb.a${P}`).add(`array.lengthb.a${O}`).add(`array.lengthb.a${I}`);
    const ds = [...Array(D).keys()], part = (k: number) => (pt === "f64" ? "it" : `it.f${k}`);
    const sum = ds.map((k) => `(lab_g_x[(size_t)i * ${D} + ${k}] - lab_g_x[(size_t)j * ${D} + ${k}]) * (lab_g_x[(size_t)i * ${D} + ${k}] - lab_g_x[(size_t)j * ${D} + ${k}])`);
    const lines = [
      "  uint32_t n = p0.n, *lab_g_near;",
      "  double r2 = p4 * p4, cell = p4 * (1 + 0x1p-20), *lab_g_x;",
      "  int64_t *lab_g_c;",
      "  lab_grid_entry *lab_g_by;",
      `  lab_g_x = malloc(((size_t)n + 1) * ${D} * sizeof(double)); lab_g_c = malloc(((size_t)n + 1) * ${D} * sizeof(int64_t)); lab_g_by = malloc(((size_t)n + 1) * sizeof(lab_grid_entry)); lab_g_near = malloc(((size_t)n + 1) * sizeof(uint32_t));`,
      "  if (!lab_g_x || !lab_g_c || !lab_g_by || !lab_g_near) lab_oom();",
      "  for (uint32_t i = 0; i < n; i++) {",
      `    ${ty(pt)} it = lab_array_getb_a${P}(p0, LAB_SMALL(i));`,
      "    int64_t key = 0;",
      ...ds.map((k) => `    lab_g_x[(size_t)i * ${D} + ${k}] = ${part(k)}; lab_g_c[(size_t)i * ${D} + ${k}] = (int64_t)floor(${part(k)} / cell); key = key * LAB_GRID_SIDE + lab_g_c[(size_t)i * ${D} + ${k}] + LAB_GRID_SIDE / 2;`),
      "    lab_g_by[i] = (lab_grid_entry){ key, i };",
      "  }",
      // The box of cells the places are in, with one more around: where it
      // has few more cells than places, each cell's run starts at a slot of
      // its own (a counting sort); else the places sorted by key, each run
      // found by halving.
      "  int64_t lab_g_lo[3] = { 0, 0, 0 }, lab_g_hi[3] = { 0, 0, 0 }, lab_g_st[3] = { 0, 0, 0 }, cells = 1;",
      `  for (int k = 0; k < ${D}; k++) { lab_g_lo[k] = INT64_MAX; lab_g_hi[k] = INT64_MIN; for (uint32_t i = 0; i < n; i++) { int64_t c = lab_g_c[(size_t)i * ${D} + k]; if (c < lab_g_lo[k]) lab_g_lo[k] = c; if (c > lab_g_hi[k]) lab_g_hi[k] = c; } }`,
      `  for (int k = ${D} - 1; k >= 0; k--) { lab_g_st[k] = cells; cells = cells * (lab_g_hi[k] - lab_g_lo[k] + 3); if (cells > 4 * (int64_t)n + 4096) break; }`,
      "  uint32_t *lab_g_start = 0;",
      "  if (cells <= 4 * (int64_t)n + 4096) {",
      "    lab_g_start = calloc((size_t)cells + 1, sizeof(uint32_t));",
      "    if (!lab_g_start) lab_oom();",
      "    for (uint32_t i = 0; i < n; i++) {",
      "      int64_t at = 0;",
      `      for (int k = 0; k < ${D}; k++) at += (lab_g_c[(size_t)i * ${D} + k] - lab_g_lo[k] + 1) * lab_g_st[k];`,
      "      lab_g_by[i].key = at;",
      "      lab_g_start[at + 1]++;",
      "    }",
      "    for (int64_t q = 0; q < cells; q++) lab_g_start[q + 1] += lab_g_start[q];",
      "    for (uint32_t i = 0; i < n; i++) lab_g_near[lab_g_start[lab_g_by[i].key]++] = i;",
      "    for (int64_t q = cells; q > 0; q--) lab_g_start[q] = lab_g_start[q - 1];",
      "    lab_g_start[0] = 0;",
      "    for (uint32_t q = 0; q < n; q++) lab_g_by[q] = (lab_grid_entry){ 0, lab_g_near[q] };",
      "  } else qsort(lab_g_by, n, sizeof(lab_grid_entry), lab_grid_order);",
    ];
    // The places are looked through in runs of 64 that any thread may
    // take, on the pool's threads when the program has them and isn't on
    // them already, each list made by the thread that found it.
    const J = `lab_grid_job_${fi}`;
    const pre = [
      `typedef struct { const double *x; const int64_t *c; const lab_grid_entry *by; const uint32_t *start; int64_t lo[3], st[3]; uint32_t n; double r2; ${OB} *ob; int64_t next; } ${J};`,
      `static void lab_grid_work_${fi}(void *arg) {`,
      `  ${J} *job = arg;`,
      "  uint32_t n = job->n, *lab_g_near = malloc(((size_t)n + 1) * sizeof(uint32_t));",
      "  if (!lab_g_near) lab_oom();",
      "  const double *lab_g_x = job->x, r2 = job->r2;",
      "  const int64_t *lab_g_c = job->c, *lab_g_lo = job->lo, *lab_g_st = job->st;",
      "  const lab_grid_entry *lab_g_by = job->by;",
      "  const uint32_t *lab_g_start = job->start;",
      `  ${OB} *ob = job->ob;`,
      "  for (;;) {",
      "    int64_t from = __atomic_fetch_add(&job->next, 64, __ATOMIC_RELAXED);",
      "    if (from >= n) break;",
      "    uint32_t to = from + 64 < n ? (uint32_t)from + 64 : n;",
      "    for (uint32_t i = (uint32_t)from; i < to; i++) {",
      "      uint32_t m = 0;",
      `      for (int o = 0; o < ${3 ** D}; o++) {`,
      "        uint32_t lo, hi;",
      "        if (lab_g_start) {",
      "          int64_t at = 0;",
      `          for (int k = 0, w = o; k < ${D}; k++, w /= 3) at += (lab_g_c[(size_t)i * ${D} + k] - lab_g_lo[k] + 1 + (w % 3 - 1)) * lab_g_st[k];`,
      "          lo = lab_g_start[at]; hi = lab_g_start[at + 1];",
      "        } else {",
      "          int64_t key = 0;",
      `          for (int k = 0, w = o; k < ${D}; k++, w /= 3) key = key * LAB_GRID_SIDE + lab_g_c[(size_t)i * ${D} + k] + (w % 3 - 1) + LAB_GRID_SIDE / 2;`,
      "          lo = 0; hi = n;",
      "          while (lo < hi) { uint32_t mid = lo + (hi - lo) / 2; if (lab_g_by[mid].key < key) lo = mid + 1; else hi = mid; }",
      "          for (hi = lo; hi < n && lab_g_by[hi].key == key; hi++) {}",
      "        }",
      "        for (uint32_t q = lo; q < hi; q++) {",
      "          uint32_t j = lab_g_by[q].i;",
      "          if (j == i) continue;",
      `          double s = ${sum[0]};`,
      ...sum.slice(1).map((x) => `          s = s + ${x};`),
      "          if (!(r2 < s)) { uint32_t z = m++; while (z > 0 && lab_g_near[z - 1] > j) { lab_g_near[z] = lab_g_near[z - 1]; z--; } lab_g_near[z] = j; }",
      "        }",
      "      }",
      `      ${IB} *ib = lab__buf_a${I}(m, 0);`,
      "      for (uint32_t q = 0; q < m; q++) ib->it[ib->lo + q] = LAB_SMALL((int64_t)lab_g_near[q]);",
      `      ob->it[ob->lo + i] = lab__view_a${I}((lab_cell *)ib, ib->lo, m);`,
      "    }",
      "  }",
      "  free(lab_g_near);",
      "}",
    ];
    return {
      pre,
      body: [
        ...lines,
        `  ${OB} *ob = lab__buf_a${O}(n, 0);`,
        `  ${J} lab_g_job = { lab_g_x, lab_g_c, lab_g_by, lab_g_start, { lab_g_lo[0], lab_g_lo[1], lab_g_lo[2] }, { lab_g_st[0], lab_g_st[1], lab_g_st[2] }, n, r2, ob, 0 };`,
        threads ? `  if (n >= 4096 && lab_pool_ready()) lab_pool_run(lab_grid_work_${fi}, &lab_g_job); else lab_grid_work_${fi}(&lab_g_job);` : `  lab_grid_work_${fi}(&lab_g_job);`,
        "  free(lab_g_x); free(lab_g_c); free(lab_g_by); free(lab_g_near); free(lab_g_start);",
      ],
    };
  }

  // contracted's one pair of axes at Float64 or Dual (`strided products`, C306):
  // result item r is the sum over count of a's items from a starts[r ÷
  // b's count] and b's from b starts[r mod it], a stride apart, as the
  // definition adds them (PRODUCTS_C). Otherwise as compiled.
  function stridedProductsC(f: SFunc): { pre: string[]; body: string[]; out: number } | null {
    const [xa, xb, sa, sb] = f.params, r = f.result;
    if (f.params.length !== 7 || typedOriginalOf(f.def) !== STRIDED_PRODUCTS || f.params.slice(4).some((t) => t !== "int")) return null;
    if (!isArray(xa) || !isArray(xb) || !isArray(sa) || sa.item !== "int" || !isArray(sb) || sb.item !== "int" || !isArray(r)) return null;
    // Float64 items, or the numbers module's Duals on all three.
    const dual = isDual(xa.item);
    if (dual ? !isDual(xb.item) || !isDual(r.item) : xa.item !== "f64" || xb.item !== "f64" || r.item !== "f64") return null;
    const T = dual ? ty(xa.item) : "double", one = dual ? "lab_spd_one" : "lab_sp_one", eight = dual ? "lab_spd_eight" : "lab_sp_eight", none = dual ? `(${T}){ 0, 0 }` : "0";
    const suffix = dual ? "2" : "";
    if (![xa, xb, sa, sb, r].every((t) => aname.has(t.key))) return null;
    arrayFns.add(`array.getb.a${sa.index}`).add(`array.getb.a${sb.index}`);
    const XB = aname.get(xa.key)!.buf, YB = aname.get(xb.key)!.buf, OB = aname.get(r.key)!.buf;
    return {
      out: r.index,
      pre: [...(dual ? [PRODUCTS_DUAL_C(T)] : []), PRODUCTS_POOL_C, PRODUCTS_ROWS_C(T, suffix, one, eight, none)],
      body: [
        "  uint32_t na = p2.n, nb = p3.n;",
        "  if ((uint64_t)na * nb > UINT32_MAX) lab_oom();",
        "  uint32_t n = na * nb;",
        `  const ${T} *xs = (const ${T} *)(((${XB} *)p0.b)->it + p0.s), *ys = (const ${T} *)(((${YB} *)p1.b)->it + p1.s);`,
        "  int64_t xn = p0.n, yn = p1.n, sa = lab__clamp(p4), sb = lab__clamp(p5), count = lab__clamp(p6);",
        `  ${OB} *ob = lab__buf_a${r.index}(n, 0);`,
        `  ${T} *out = (${T} *)(ob->it + ob->lo);`,
        "  int64_t *bs = malloc(((size_t)nb + 1) * sizeof(int64_t)), *as = malloc(((size_t)na + 1) * sizeof(int64_t));",
        "  char *bok = malloc((size_t)nb + 1), *aok = malloc((size_t)na + 1);",
        "  if (!bs || !bok || !as || !aok) lab_oom();",
        `  for (uint32_t j = 0; j < nb; j++) { bs[j] = lab__clamp(lab_array_getb_a${sb.index}(p3, LAB_SMALL(j))); bok[j] = (char)lab_sp_in(bs[j], sb, count, yn); }`,
        `  for (uint32_t i = 0; i < na; i++) { as[i] = lab__clamp(lab_array_getb_a${sa.index}(p2, LAB_SMALL(i))); aok[i] = (char)lab_sp_in(as[i], sa, count, xn); }`,
        `  lab_sp_job${suffix} job = { xs, ys, out, as, bs, aok, bok, na, nb, 0, sa, sb, count };`,
        `  if (na > 2 && (uint64_t)n * (uint64_t)(count > 0 ? count : 0) >= LAB_SP_WORK) lab_sp_share(lab_sp_rows${suffix}, &job); else lab_sp_rows${suffix}(&job);`,
        "  free(as); free(aok);",
        "  free(bs); free(bok);",
      ],
    };
  }

  // The arrays a loop keeps open: an input that is an array whose items the
  // loop reads and replaces, round after round. Each read asked again where
  // the items are and whether they are kept as bytes, and each replace
  // whether anyone else holds the array, though only the loop could have
  // changed any of it (fannkuch's flips: half its time). An open array has
  // those beside it (a struct of its own, arrayC), worked out as the loop starts and
  // when the array itself is another; a replace that has to copy, or keep
  // its Ints wide, brings them up to date.
  //
  // `alone`: the loop does nothing with the array but read it, replace its
  // items and go round with it, or give it away as the round or the loop
  // ends, so once nobody else holds it nobody will. Nor is the array used
  // after it is replaced: it is then held twice for the replace, which gives
  // back the same array where the position is outside it (I2008).
  // Else each replace asks who holds it, as before. JavaScript's loops keep
  // an array's buffer the same way where nothing is replaced (kept-arrays.ts).
  type Open = { a: number; alone: boolean };
  function opened(f: SFunc, i: number, isCounted: (j: number) => boolean): Map<number, Open> {
    const all = new Map<number, Open>();
    f.params.forEach((t, j) => {
      if (!isArray(t)) return;
      let puts = 0, reads = 0, kept = true, alone = true;
      const mine = (e: SExpr) => e.k === "local" && e.i === j;
      // The array replaced any number of times, from j.
      const put = (e: SExpr): boolean => e.k === "rt" && ARRAY_FN.exec(e.fn)?.[1] === "replaceAt" && (mine(e.args[0]) || put(e.args[0]));
      const times = (e: SExpr): number => (mine(e) ? 1 : kids(e).reduce((n, k) => n + times(k), 0));
      const walk = (e: SExpr): void => {
        if (mine(e)) { alone = false; return; }
        if (e.k === "rt" && mine(e.args[0] ?? e)) {
          const op = ARRAY_FN.exec(e.fn)?.[1];
          if (op === "at" || op === "get" || op === "length" || op === "replaceAt") {
            if (op === "replaceAt") puts++; else if (op !== "length") reads++;
            e.args.slice(1).forEach(walk);
            return;
          }
        }
        if (e.k === "call" && e.fn === i && e.tail) {
          e.args.forEach((a, k) => { if (k === j) { if (mine(a)) return; if (!put(a)) kept = false; } walk(a); });
          return;
        }
        kids(e).forEach(walk);
      };
      // Where a round ends: the array used once there is given away.
      (function last(e: SExpr) {
        if (e.k === "if") { walk(e.cond); last(e.then); last(e.else); }
        else if (e.k === "let") { walk(e.value); last(e.body); }
        else if (e.k === "case") { walk(e.scrut); e.arms.forEach((a) => a && last(a)); }
        else if (times(e) === 1 && !found(e, (x) => put(x) || (x.k === "rt" && mine(x.args[0] ?? x)))) { if (!(e.k === "call" && e.fn === i && mine(e.args[j]))) kept = false; }
        else walk(e);
      })(f.body);
      // Replaced while it is used again after, in the order things run.
      const again = (e: SExpr, live: boolean): boolean => {
        const uses = (...xs: SExpr[]) => live || xs.some((x) => times(x) > 0);
        if (e.k === "if") return again(e.cond, uses(e.then, e.else)) || again(e.then, live) || again(e.else, live);
        if (e.k === "let") return again(e.value, uses(e.body)) || again(e.body, live);
        if (put(e) && e.k === "rt") return (mine(e.args[0]) ? live : again(e.args[0], uses(e.args[1], e.args[2]))) || again(e.args[1], true) || again(e.args[2], true);
        const ks = kids(e);
        return ks.some((k, n) => again(k, uses(...ks.filter((_, m) => m !== n))));
      };
      if (alone && again(f.body, false)) alone = false;
      // (One the loop was lent is only read: a replace of it copies.)
      if (isCounted(j) ? puts || (reads && kept && t.item === "int") : !puts && reads && kept && t.item === "int") all.set(j, { a: t.index, alone });
    });
    return all;
  }

  function func(f: SFunc, i: number): string {
    const loops = calls(f.body).some((x) => x.fn === i && x.tail);
    const local = (j: number) => (j < f.params.length ? `p${j}` : `l${j}`);
    // (A group's labels are in one C function: each its own.)
    let temps = 0, labels = slotsOf.get(i)?.labels.n ?? 0;
    const decls: string[] = [];
    flagged.clear();
    const temp = (t: LType) => { const n = `t${temps++}`; decls.push(`  ${ty(t)} ${n};`); return n; };
    // Every local is declared once at the top: a let in one branch of an
    // if is still one variable.
    f.locals.forEach((t, j) => { if (j >= f.params.length) decls.push(`  ${ty(t)} ${local(j)};`); });
    // A lent input isn't this function's to give on or drop, nor is a
    // local that holds it or a part of it without a count (C241).
    const mine = lent.get(i);
    // A body written by hand here is one place, the function's.
    const whole = (): string[] => {
      if (!notes) return [];
      here = { e: f.body, f };
      const at = placeNo();
      here = null;
      return [`  int lab__was __attribute__((cleanup(lab__nt_back))) = lab__nt_at; lab__nt_at = ${at};`];
    };
    const products = stridedProductsC(f);
    if (products) {
      const body = [...products.body, ...f.params.flatMap((t, j) => (counted(t) && !mine?.has(j) ? [`  ${drop(t, `p${j}`)}`] : [])), `  return lab__view_a${products.out}((lab_cell *)ob, ob->lo, n);`];
      const text = [PRODUCTS_C, ...products.pre, `// ${f.name.replace(/\n/g, " ")}, eight sums at once`, `${header(i, !!mine)} {`, ...whole(), ...body, "}"].join("\n");
      if (!mine) return text;
      const ps = f.params.map((_, j) => `p${j}`);
      return [text, `${header(i)} {`, `  ${ty(f.result)} r = ${bnames.get(i)}(${ps.join(", ")});`, ...[...mine].map((j) => `  ${drop(f.params[j], `p${j}`)}`), "  return r;", "}"].join("\n");
    }
    const grid = gridC(f, i);
    if (grid) {
      const body = [...grid.body, ...f.params.flatMap((t, j) => (counted(t) && !mine?.has(j) ? [`  ${drop(t, `p${j}`)}`] : [])), `  return lab__view_a${(f.result as AType).index}((lab_cell *)ob, ob->lo, n);`];
      const text = [GRID_C, ...grid.pre, `// ${f.name.replace(/\n/g, " ")}, on a grid`, `${header(i, !!mine)} {`, ...whole(), ...body, "}"].join("\n");
      if (!mine) return text;
      const ps = f.params.map((_, j) => `p${j}`);
      return [text, `${header(i)} {`, `  ${ty(f.result)} r = ${bnames.get(i)}(${ps.join(", ")});`, ...[...mine].map((j) => `  ${drop(f.params[j], `p${j}`)}`), "  return r;", "}"].join("\n");
    }
    const aliases = mine ? borrowed(f.body, mine, owns) : new Set<number>();
    const isCounted = (j: number) => counted(f.locals[j]) && !aliases.has(j);
    // A part of a lent input read into such a local: no count taken.
    const aliased = (e: SExpr & { k: "let" }): string | null => {
      if (!aliases.has(e.i)) return null;
      const v = e.value;
      if (v.k === "field" && v.rec.k === "local" && !isCounted(v.rec.i) && stackOf(v.t)) {
        // A lent fold's stack: its top read as it is; the rest below it
        // can't be lent (a copy of its own).
        if (v.i === 0) return `((lab_stack *)${local(v.rec.i)})->it[((lab_stack *)${local(v.rec.i)})->n - 1]`;
        throw new Error(`C: a lent fold's stack read below its top into a local (${f.name})`);
      }
      if (v.k === "field" && v.rec.k === "local" && !isCounted(v.rec.i)) return sized(v.t, v.c, v.i, `((${cname(v.t, v.c)} *)${local(v.rec.i)})->f${v.i}`);
      // A capture of a lent closure (C306).
      if (v.k === "cap" && !isCounted(0)) return `((${shapeName.get(v.shape)} *)p0)->c${v.i}`;
      if (v.k === "get" && !v.t.mutable && v.rec.k === "local" && !isCounted(v.rec.i)) return rawBytes && v.t.key === BYTES_T ? `lab__bytes_list(${local(v.rec.i)}.f${v.i})` : `${local(v.rec.i)}.f${v.i}`;
      return null;
    };
    // The arrays a loop keeps open (below, `opened`): input to its item type's
    // number, and whether only reads, replaces and the next round see it.
    const open = loops && !lowered.int32 ? opened(f, i, isCounted) : new Map<number, Open>();
    // The counted locals e reads before setting them. `cap` reads the
    // closure, input 0.
    const memo = new Map<SExpr, Set<number>>();
    const free = (e: SExpr): Set<number> => {
      let s = memo.get(e);
      if (s) return s;
      s = new Set<number>();
      const bound = e.k === "let" ? e.i : e.k === "case" ? e.s : e.k === "attempt" ? e.res : -1;
      if (e.k === "local") { if (isCounted(e.i)) s.add(e.i); }
      else if (e.k === "cap") { if (isCounted(0)) s.add(0); }
      else if (e.k === "let" || e.k === "case") { free(e.k === "let" ? e.value : e.scrut).forEach((x) => s!.add(x)); kids(e).slice(1).forEach((k) => free(k).forEach((x) => x !== bound && s!.add(x))); }
      else if (e.k === "attempt") { free(e.body).forEach((x) => s!.add(x)); free(e.ok).forEach((x) => x !== bound && s!.add(x)); free(e.otherwise).forEach((x) => s!.add(x)); }
      else if (e.k === "handle") { free(e.body).forEach((x) => s!.add(x)); free(e.arm).forEach((x) => x !== e.reason && s!.add(x)); }
      else kids(e).forEach((k) => free(k).forEach((x) => s!.add(x)));
      memo.set(e, s);
      return s;
    };
    const union = (...xs: Set<number>[]) => new Set(xs.flatMap((x) => [...x]));
    const without = (xs: Set<number>, j: number) => new Set([...xs].filter((x) => x !== j));
    // Drops for the locals live here that `rest` and `after` don't use.
    const drops = (live: Set<number>, rest: Set<number>, after: Set<number>, d: string) =>
      [...live].filter((j) => !rest.has(j) && !after.has(j)).map((j) => `${d}${drop(f.locals[j], local(j))}`);
    // An item read from an array that outlives it, into a local only read
    // or lent on (C265: the greenhouse's moth read by number for `met`;
    // C266: a cell's moth numbers, read for each moth around it, whose
    // count changed atomically from every thread): the item as it is in the array, no count taken, and none
    // given back. Past the end, the stand-in is the local's own, and a flag
    // says to drop it.
    const peeked = (e: SExpr & { k: "let" }, pre: string[], d: string, after: Set<number>): boolean => {
      const v = e.value;
      if (v.k !== "attempt" || v.spent || v.resumes || v.ok.k !== "local" || v.ok.i !== v.res) return false;
      const r = v.body, m = r.k === "rt" && !r.host ? ARRAY_FN.exec(r.fn) : null;
      if (!m || m[1] !== "at" || r.k !== "rt" || r.args[0].k !== "local" || typeOf(r.args[1], f.locals) !== "int") return false;
      const a = r.args[0].i;
      // A record, or an array or table (only read, as owns says; data is
      // taken apart by a case, so not that).
      const t = f.locals[e.i];
      if (!isCounted(e.i) || !(isRecord(t) || isArray(t) || isTable(t)) || owns(e.body, e.i) || (isCounted(a) && !after.has(a))) return false;
      const live = union(after, without(free(e.body), e.i));
      if ([...free(v.otherwise)].some((j) => !live.has(j))) return false;
      const has = `array.has.a${m[2]}`, peek = `array.peek.a${m[2]}`;
      arrayFns.add(has).add(peek);
      const [k] = args([r.args[1]], pre, d, live);
      const kt = temp("int"), x = local(e.i), fl = `${x}_own`;
      if (!decls.includes(`  int ${fl};`)) decls.push(`  int ${fl};`);
      pre.push(`${d}${kt} = ${k};`, `${d}if (${cName(has)}(${local(a)}, ${kt})) {`, `${d}  ${x} = ${cName(peek)}(${local(a)}, ${kt});`, `${d}  ${fl} = 0;`, `${d}} else {`, `${d}  lab_int_drop(${kt});`);
      const other: string[] = [];
      const y = ex(v.otherwise, other, d + "  ", live);
      pre.push(...other, `${d}  ${x} = ${y};`, `${d}  ${fl} = 1;`, `${d}}`);
      flagged.set(x, fl);
      return true;
    };

    // Where no answer goes, innermost last (none: out of the function),
    // and the owned temporaries an expression is holding while its other
    // parts run.
    const targets: Target[] = [];
    // The labels some way out goes to: one nothing goes to isn't written
    // (an unused label is a warning; C101).
    const jumped = new Set<string>();
    const at = (d: string, label: string) => (jumped.has(label) ? [`${d}${label}:`] : []);
    const pending: { t: LType; v: string; lent?: boolean }[] = [];
    // Cells taken apart (takeApart) that the next new cell of the same
    // fields can have, innermost last: v holds the cell, or 0 if it was
    // shared. Every way on either uses it or frees it.
    const tokens: { v: string; fields: string; alive: boolean; used: boolean }[] = [];
    const letGo = (ts: typeof tokens, d: string) => ts.filter((x) => x.alive).map((x) => ((x.used = true), `${d}if (${x.v}) { lab_free(${x.v}); ${x.v} = 0; }`));
    // Branches with the tokens alive before them: one a branch uses is
    // freed at the start of each branch that doesn't.
    const branches = (gens: (() => string[])[], d: string): string[][] => {
      const live = tokens.filter((x) => x.alive);
      const done = gens.map((g) => { live.forEach((x) => (x.alive = true)); const lines = g(); return { lines, gone: live.filter((x) => !x.alive) }; });
      const taken = live.filter((x) => done.some((b) => b.gone.includes(x)));
      live.forEach((x) => (x.alive = !taken.includes(x)));
      return done.map((b) => [...letGo(taken.filter((x) => !b.gone.includes(x)).map((x) => ({ ...x, alive: true })), d), ...b.lines]);
    };
    // Going out with no answer from a point where `after` is live: drop
    // what the target won't use, then jump (or return a zero).
    // `none`: going out because there is no answer (status 1), known here.
    // Where every way to a label is such a one, the status is neither set
    // nor asked about there: the mark at its end says whose it is.
    const unsure = new Set<string>();
    const none = (d: string, after: Set<number>): string[] => {
      const t = targets.at(-1);
      return [`${d}lab_st = 1;${t ? ` //${t.label}` : ""}`, ...out(d, after, true)];
    };
    const out = (d: string, after: Set<number>, sure = false): string[] => {
      const t = targets.at(-1);
      if (t) jumped.add(t.label);
      if (t && !sure) unsure.add(t.label);
      const gone = [...after].filter((j) => !t?.keep.has(j)).map((j) => `${d}${drop(f.locals[j], local(j))}`);
      const temps = pending.slice(t?.pending ?? 0).filter((x) => counted(x.t) && !x.lent).map((x) => `${d}${drop(x.t, x.v)}`);
      return [...gone, ...temps, ...letGo(tokens, d), t ? `${d}goto ${t.label};` : f.partial ? `${d}return ${zero(f.result)};` : `${d}abort(); // no answer, and nowhere to go`];
    };
    // A label to go to, with what it keeps.
    const within = <T>(keep: Set<number>, body: (label: string) => T): T => {
      const label = `L${labels++}`;
      targets.push({ label, keep, pending: pending.length });
      try { return body(label); } finally { targets.pop(); }
    };

    // The arguments of a call or a constructor, left to right: one whose
    // code needs statements first puts the ones before it in locals, so
    // they are read before those statements run (they may drop a cell, or
    // go out with no answer, dropping them).
    function args(es: SExpr[], pre: string[], d: string, after: Set<number>): string[] {
      const xs: string[] = [];
      const mark = pending.length;
      // What the ones after each read, from the end once (a written list
      // has ten thousand, L181b); a set shared while nothing adds to it.
      const laters: Set<number>[] = new Array(es.length);
      for (let k = es.length - 1, acc = after; k >= 0; k--) { laters[k] = acc; const s = free(es[k]); if (s.size) acc = union(acc, s); }
      // The earlier ones that would go into temps: not numbers, not held yet.
      let open: number[] = [];
      es.forEach((a, k) => {
        const later = laters[k];
        // The earlier ones go into temps (owned, so a way out drops them)
        // if this one has statements: named before it's printed. An input
        // lent to this function and lent on (to its next round) is its
        // caller's to drop (I3030).
        const lent = (e: SExpr, x: string) => e.k === "local" && !isCounted(e.i) && x === local(e.i);
        const held = open.map((j) => ({ j, t: typeOf(es[j], f.locals), lent: lent(es[j], xs[j]) })).map((h) => ({ ...h, v: temp(h.t) }));
        pending.push(...held);
        const mine: string[] = [];
        const x = ex(a, mine, d, later);
        if (mine.length) {
          for (const h of held) { pre.push(`${d}${h.v} = ${xs[h.j]};`); xs[h.j] = h.v; }
          pre.push(...mine);
          open = [];
        } else pending.splice(pending.length - held.length);
        if (!/^(\d[\w.+-]*|\(-?[\d.e+-]+\))$/.test(x) && !pending.some((p) => p.v === x)) open.push(k);
        xs.push(x);
      });
      pending.splice(mark);
      return xs;
    }
    // An array's position as an int64_t: a loop's count (C207e) or a
    // literal as it is; an Int past the small ones is past any array too.
    function index(k: SExpr, pre: string[], d: string, after: Set<number>): string {
      if (k.k === "int" && k.v >= 0n && k.v < 1n << 32n) return `INT64_C(${k.v})`;
      if (k.k === "rt" && k.fn === "i64.box" && k.args[0].k === "local") return local(k.args[0].i);
      // A sum of counts (I3019): one that isn't small is past any array too.
      if (k.k === "rt" && k.fn === "i64.whole") return ex(k.args[0], pre, d, after);
      return `lab__index(${args([k], pre, d, after)[0]})`;
    }
    // An item of an open array replaced: in the array the loop holds, whose
    // name is then the array changed. Null when e isn't one, or the array
    // as it was is used after.
    function putOpen(e: SExpr & { k: "rt" }, pre: string[], d: string, after: Set<number>): string | null {
      const under = (x: SExpr, live: Set<number>): number => {
        if (x.k === "local") return open.has(x.i) && !live.has(x.i) ? x.i : -1;
        return x.k === "rt" && ARRAY_FN.exec(x.fn)?.[1] === "replaceAt" ? under(x.args[0], union(union(live, free(x.args[1])), free(x.args[2]))) : -1;
      };
      const [on, ...given] = e.args, bare = on.k === "local";
      // Read by what it is given (`replace in array(p, i, p item at j)`),
      // the array is lent for that first.
      const j = bare ? under(on, after) : under(on, union(union(after, free(given[0])), free(given[1])));
      if (j < 0) return null;
      if (!bare && ex(on, pre, d, union(union(after, free(given[0])), free(given[1]))) !== local(j)) throw new Error(`C: an open array lost (${f.name})`);
      if (!bare) pending.push({ t: f.locals[j], v: local(j) });
      const live = bare ? union(after, new Set([j])) : after, k0 = given[0];
      const count = k0.k === "int" || (k0.k === "rt" && k0.fn === "i64.box");
      const xs = count ? [index(k0, pre, d, live), ...args([given[1]], pre, d, live)] : args(given, pre, d, live).map((x, n) => (n ? x : `lab__index(${x})`));
      if (!bare) pending.pop();
      const fn = `array.putOpen.a${open.get(j)!.a}`;
      arrayFns.add(fn);
      if (!open.get(j)!.alone) pre.push(`${d}o${j}.own = 0;`);
      const c = `${cName(fn)}(&${local(j)}, &o${j}, ${xs.join(", ")})`;
      pre.push(`${d}${notes ? noted(`(${c}, 0)`) : c};`);
      return local(j);
    }
    // A field of rec (data, a record or a box): rec is borrowed, the field
    // dup'd, and rec dropped if this was its last use.
    // `made`: at gives a value of its own, not dup'd (a fold's stack below
    // its top, a copy).
    function borrow(rec: SExpr, t: LType, at: (r: string) => string, pre: string[], d: string, after: Set<number>, made = false): string {
      const read = (r: string) => { const v = at(r); return counted(t) && !made ? dup(t, v) : v; };
      if (rec.k === "local") {
        if (!isCounted(rec.i) || after.has(rec.i)) return read(local(rec.i));
        const v = temp(t);
        pre.push(`${d}${v} = ${read(local(rec.i))};`, `${d}${drop(f.locals[rec.i], local(rec.i))}`);
        return v;
      }
      const rt = typeOf(rec, f.locals);
      const r = ex(rec, pre, d, after);
      if (!counted(rt)) return read(r);
      const owned = temp(rt), v = temp(t);
      pre.push(`${d}${owned} = ${r};`, `${d}${v} = ${read(owned)};`, `${d}${drop(rt, owned)}`);
      return v;
    }
    // Lets reading fields of a record held as a C struct (machine's
    // Machine, taken apart each step) that is no longer needed after
    // them: the fields move into the locals, with no dup now and no drop
    // of the struct after, and the fields nobody took are dropped. A
    // struct's fields hold one count each, so nothing else can hold them
    // through it (C220: in WebAssembly the GC does it). As takeApart does
    // for a cell. The body after them, or null.
    function moved(e: SExpr & { k: "let" }, pre: string[], d: string, after: Set<number>): SExpr | null {
      if (e.value.k !== "get" || e.value.rec.k !== "local" || e.value.t.mutable) return null;
      const r = e.value.rec.i, t = e.value.t;
      // (A file's Bytes holds its bytes, not its list: C350.)
      if (!isCounted(r) || after.has(r) || (rawBytes && t.key === BYTES_T)) return null;
      const reads: { i: number; f: number }[] = [];
      let body: SExpr = e;
      while (body.k === "let" && body.value.k === "get" && body.value.rec.k === "local" && body.value.rec.i === r && body.i !== r && !reads.some((x) => x.i === (body as { i: number }).i || x.f === ((body as { value: { i: number } }).value.i))) {
        reads.push({ i: body.i, f: body.value.i });
        body = body.body;
      }
      const rest = free(body);
      if (rest.has(r)) return null;
      const taken = new Set(reads.map((x) => x.f));
      pre.push(...reads.map((x) => `${d}${local(x.i)} = ${local(r)}.f${x.f};`));
      t.fields.forEach((x, j) => { if (!taken.has(j) && counted(x.t)) pre.push(`${d}${drop(x.t, `${local(r)}.f${j}`)}`); });
      for (const x of reads) if (isCounted(x.i) && !rest.has(x.i) && !after.has(x.i)) pre.push(`${d}${drop(f.locals[x.i], local(x.i))}`);
      return body;
    }
    // The same for a record made of fields of one held as a struct and not
    // needed after (machine's `stepped`: the next machine made of the one
    // `executed` gave, a field changed): its fields read are moved into
    // locals first, the rest dropped, and the new record made of those.
    function movedOut(es: SExpr[], pre: string[], d: string, after: Set<number>): SExpr[] {
      const reads = (e: SExpr, r: number): number => (e.k === "get" && e.rec.k === "local" && e.rec.i === r ? 1 : 0) + kids(e).reduce((n, k) => n + reads(k, r), 0);
      const uses = (e: SExpr, r: number): number => (e.k === "local" && e.i === r ? 1 : 0) + kids(e).reduce((n, k) => n + uses(k, r), 0);
      const binds = (e: SExpr, r: number): boolean => ((e.k === "let" && e.i === r) || (e.k === "case" && e.s === r)) || kids(e).some((k) => binds(k, r));
      const rs = new Set<number>();
      for (const e of es) for (const x of walk(e)) if (x.k === "get" && x.rec.k === "local" && !x.t.mutable) rs.add(x.rec.i);
      let out = es;
      for (const r of rs) {
        const t = f.locals[r];
        if (!isRecord(t) || t.mutable || !isCounted(r) || after.has(r) || (rawBytes && t.key === BYTES_T)) continue;
        if (out.some((e) => uses(e, r) !== reads(e, r) || binds(e, r))) continue;
        const into = new Map<number, number>();
        for (const e of out) for (const x of walk(e)) if (x.k === "get" && x.rec.k === "local" && x.rec.i === r && !into.has(x.i)) {
          const j = f.locals.push(t.fields[x.i].t) - 1;
          decls.push(`  ${ty(f.locals[j])} ${local(j)};`);
          into.set(x.i, j);
          pre.push(`${d}${local(j)} = ${local(r)}.f${x.i};`);
        }
        t.fields.forEach((x, j) => { if (!into.has(j) && counted(x.t)) pre.push(`${d}${drop(x.t, `${local(r)}.f${j}`)}`); });
        const swap = (x: SExpr): SExpr => (x.k === "get" && x.rec.k === "local" && x.rec.i === r ? { k: "local", i: into.get(x.i)! } : mapKids(x, swap));
        out = out.map(swap);
      }
      return out;
    }
    // A call as a statement of its own, in order: it may drop what an
    // argument beside it still reads (C runs those in any order).
    function stated(call: string, t: LType, pre: string[], d: string): string {
      const v = temp(t);
      pre.push(`${d}${v} = ${noted(call)};`);
      return v;
    }
    // A wait till a moment (scalar.ts parkTill): the program sleeps till
    // then, as wasm-rt.ts's fpark.
    function park(e: SExpr & { k: "rt" }, pre: string[], d: string, after: Set<number>): string {
      rts.add("world.now"); rts.add("world.sleep");
      const [at] = args(e.args, pre, d, after);
      pre.push(`${d}lab_world_sleep(${at} - lab_world_now());`);
      return "0";
    }
    // A call of something with one answer or none: if it has none, out.
    function checked(call: string, t: LType, pre: string[], d: string, after: Set<number>): string {
      const v = temp(t);
      pre.push(`${d}${v} = ${noted(call)};`, `${d}if (lab_st) {`, ...out(d + "  ", after), `${d}}`);
      return v;
    }

    // An expression, with the statements it needs first. `after`: the
    // counted locals used after it.
    function ex(e: SExpr, pre: string[], d: string, after: Set<number>): string {
      if (!notes) return exOf(e, pre, d, after);
      const was = here;
      here = { e, f };
      const x = exOf(e, pre, d, after);
      here = was;
      return x;
    }
    function exOf(e: SExpr, pre: string[], d: string, after: Set<number>): string {
      switch (e.k) {
        case "num": return num(e.v);
        case "bool": return e.v ? "1" : "0";
        case "int": return lowered.int32 ? `((int32_t)${e.v})` : intLit(e.v);
        case "text": return textLit(e.v);
        case "rt": {
          // derivative(f) carried by f (I245): f's maker, given f (which
          // it owns, as a closure's code does).
          if (e.fn === "derived") {
            const [x] = args(e.args, pre, d, after);
            const ft = typeOf(e.args[0], f.locals), t = temp(ft);
            pre.push(`${d}${t} = ${x};`);
            return stated(`((lab_cell *(*)(lab_cell *))((lab_dclosure *)${t})->d)(${t})`, e.host!.t, pre, d);
          }
          const st = STACK.exec(e.fn);
          if (st) {
            rts.add("handlers");
            let n = effectNums.get(st[2]);
            if (n === undefined) effectNums.set(st[2], (n = effectNums.size));
            const xs = args(e.args, pre, d, after);
            const more = STACK_MORE[st[1]];
            if (more) {
              rts.add("handlers.more");
              return stated(`${more}(${[String(n), ...(st[1] === "hnear" ? [st[3]] : []), ...xs].join(", ")})`, e.host!.t, pre, d);
            }
            const c = st[1] === "hpush" ? `lab_handlers_push(${n}, ${xs.length}, (lab_cell *[]){ ${xs.join(", ")} })` : st[1] === "hpop" ? `lab_handlers_pop(${n})` : st[1] === "hhas" ? `lab_handlers_has(${n})` : st[1] === "htake" ? `lab_handlers_take(${n}, ${st[3]})` : st[1] === "hrest" ? `lab_handlers_rest(${n})` : st[1] === "hgive" ? `lab_handlers_give(${n})` : `lab_handlers_case(${n}, ${st[3]})`;
            return stated(c, e.host!.t, pre, d);
          }
          // A draw (G29f1, GPU-DESKTOP.md): its mesh, instances and
          // captures packed into its site's words, a cell the host draws.
          const dw = /^frame\.draw:(\d+)$/.exec(e.fn);
          if (dw) {
            drawsUsed.set(Number(dw[1]), e.args.map((a) => typeOf(a, f.locals)));
            return stated(`lab__draw_${dw[1]}(${args(e.args, pre, d, after).join(", ")})`, "host", pre, d);
          }
          if (isPark(e.fn)) return park(e as SExpr & { k: "rt" }, pre, d, after);
          // `array of` a range (C207b): the array filled with 0 to n − 1
          // straight away, no list made to be copied in and freed.
          const ofRange = ARRAY_FN.exec(e.fn), r0 = e.args[0];
          // `array of` a table's keys (`keys of`, C58j): the array filled
          // from its slots, no list made to be copied in and freed (swarm's
          // every tick, a fifth of its native run).
          const ofKeys = ofRange?.[1] === "of" && r0?.k === "rt" ? TABLE_FN.exec(r0.fn) : null;
          if (ofKeys?.[1] === "entries" && ofKeys[3] !== undefined && r0?.k === "rt") {
            const t = lowered.tables[Number(ofKeys[2])], a = lowered.arrays[Number(ofRange![2])];
            const sameKey = a.item === t.keyT || (isRecord(a.item) && isRecord(t.keyT) && a.item.key === t.keyT.key);
            if (!t.set && keyList(t, t.entries[Number(ofKeys[3])]) && sameKey) {
              arrayFns.add(e.fn).add(r0.fn);
              const at: [number, number, number] = [t.index, Number(ofKeys[3]), a.index];
              if (!keyArrays.some((x) => x.join() === at.join())) keyArrays.push(at);
              return stated(`lab__keys_t${at[0]}_e${at[1]}_a${at[2]}(${args(r0.args, pre, d, after).join(", ")})`, a, pre, d);
            }
          }
          // A written list's items put straight in (written-arrays.ts, I2017).
          if (ofRange?.[1] === "ofItems") {
            const a = lowered.arrays[Number(ofRange[2])], laid = laidOut(e);
            if (laid) return `((${aname.get(a.key)!.view})${laid})`;
            const xs = args(e.args, pre, d, after);
            arrayFns.add(e.fn);
            return stated(`${cName(e.fn)}(${xs.length ? `(${ty(a.item)}[]){ ${xs.join(", ")} }` : "0"}, ${xs.length})`, a, pre, d);
          }
          if (ofRange?.[1] === "of" && r0?.k === "rt" && (r0.fn === "int.range" && lowered.arrays[Number(ofRange[2])].item === "int" || r0.fn === "number.range" && lowered.arrays[Number(ofRange[2])].item === "f64")) {
            const fn = `array.${r0.fn === "int.range" ? "range" : "rangeF"}.a${ofRange[2]}`;
            arrayFns.add(fn);
            return stated(`${cName(fn)}(${args(r0.args, pre, d, after).join(", ")})`, lowered.arrays[Number(ofRange[2])], pre, d);
          }
          // C201: an in-place map's slots in runs on the threads
          // (par-columns.ts): the count and the array lent; 1 if it ran.
          const rg = /^par:range:(\d+)$/.exec(e.fn);
          if (rg) {
            if (!e.args.every((a) => a.k === "local")) throw new Error(`${e.fn} takes locals`);
            ranges.set(Number(rg[1]), aname.get((typeOf(e.args[1], f.locals) as AType).key)!.view);
            return stated(`lab_range_${rg[1]}(${e.args.map((a) => local((a as SExpr & { k: "local" }).i)).join(", ")})`, "i32", pre, d);
          }
          // C61e3: two calls of a function on the threads (dcC, bothC).
          if (e.fn === "par:both.on") return stated("lab_dc_on()", "i32", pre, d);
          const bo = /^par:both(\.second)?:(\d+)$/.exec(e.fn);
          if (bo) {
            const gi = Number(bo[2]);
            boths.add(gi);
            if (bo[1]) return stated(`lab_both_r_${gi}`, funcs[gi].result, pre, d);
            return checked(atOnce(e, `lab_both_${gi}(${args(e.args, pre, d, after).join(", ")})`), funcs[gi].result, pre, d, after);
          }
          if (e.fn === "par:together") {
            const n = togetherSite(typeOf(e.args[0], f.locals) as DType, e.host!.t as DType);
            return checked(atOnce(e, `lab_par_together_${n}(${args(e.args, pre, d, after).join(", ")})`), e.host!.t, pre, d, after);
          }
          if (isSplit(e.fn)) {
            splits = true;
            const xs = args(e.args, pre, d, after);
            if (e.fn !== "choose.split") return stated(`${cName(e.fn)}(${xs.join(", ")})`, "f64", pre, d);
            const t = e.host!.t as DType;
            if (!splitLists.has(t.key)) splitLists.set(t.key, { n: splitLists.size, t });
            return stated(`lab_split_${splitLists.get(t.key)!.n}(${xs[0]})`, t, pre, d);
          }
          const sh = /^par:(count|all|first):search$/.exec(e.fn);
          if (sh) return checked(atOnce(e, `lab_par_search_${countSite(typeOf(e.args[0], f.locals) as FType, sh[1] as SearchHow)}(${args(e.args, pre, d, after).join(", ")})`), e.host!.t, pre, d, after);
          const ch = /^par:chunks:(\d+)(?::(\d+))?$/.exec(e.fn);
          if (ch) {
            const gi = Number(ch[1]), g = funcs[gi];
            chunked.set(gi, ch[2] === undefined ? null : Number(ch[2]));
            if (ch[2] === undefined) { const ti = (g.result as TType).index; arrayFns.add(`table.atb.t${ti}`).add(`table.put.t${ti}`); }
            arrayFns.add(`array.length.a${(g.params[0] as AType).index}`);
            return stated(atOnce(e, `lab_par_chunks_${gi}(${args(e.args, pre, d, after).join(", ")})`), g.result, pre, d);
          }
          if (isPar(e.fn)) {
            const job = (e.fn.startsWith("par:fold:") ? e.fn.slice(9) : e.fn.slice(4)) as ParJob, ta = typeOf(e.args[0], f.locals) as AType;
            const n = parSite(ta, typeOf(e.args[1], f.locals) as FType, job === "all" || job === "any" || folds(job) ? ta : e.host!.t as AType, job, job === "with" ? typeOf(e.args[3], f.locals) as FType : undefined);
            return checked(atOnce(e, `lab_par_map_${n}(${args(e.args, pre, d, after).join(", ")})`), e.host!.t, pre, d, after);
          }
          if (isPerform(e.fn)) {
            const h = hostOf(e.fn)!;
            let n = hostsUsed.get(h.op);
            if (n === undefined) hostsUsed.set(h.op, (n = hostsUsed.size));
            hostTypes.set(h.op, e.host!.t);
            return checked(`lab_host_${n}(${args(e.args, pre, d, after).join(", ")})`, e.host!.t, pre, d, after);
          }
          // A loop's counts untagged (C207e, untagged-ints.ts): int64_ts
          // compared and stepped as they are; an Int given is lent.
          const i64 = I64_FN.exec(e.fn);
          // A range's items as one int64 (C207p, range-choices.ts): the next
          // in the low half, the end in the high; a thread's split keeps one.
          if (i64 && (i64[1] === "range" || i64[1] === "rangeSplit")) {
            i64RangeUsed = true;
            if (i64[1] === "rangeSplit") splits = true;
            return stated(`lab__i64_range${i64[1] === "rangeSplit" ? "_split" : ""}(${args(e.args, pre, d, after)[0]})`, "i64", pre, d);
          }
          if (i64?.[1] === "whole") return `lab__int64(${ex(e.args[0], pre, d, after)})`;
          if (i64) {
            const gone: number[] = [];
            const xs = e.args.map((a, k) => {
              if (a.k === "int") return `INT64_C(${a.v})`;
              if (a.k === "rt" && a.fn === "i64.lit" && a.args[0].k === "int") return `INT64_C(${a.args[0].v})`;
              if (a.k !== "local") throw new Error(`${e.fn} takes locals and literals`);
              if (isCounted(a.i) && !after.has(a.i) && !e.args.slice(k + 1).some((b) => b.k === "local" && b.i === a.i)) gone.push(a.i);
              return local(a.i);
            });
            if (i64[1] === "add" || i64[1] === "sub" || i64[1] === "walkIn") i64Used = true;
            // A value leaving the small range: the round again as written
            // (C207i, untagged-ints.ts valueLoop).
            if (i64[1] === "muladdv") {
              // k·x + c (C207q): x tested against the bounds k and c give,
              // which the C compiler works out once.
              const v = temp("i64");
              pre.push(`${d}if (${xs[0]} > (lab__max - ${xs[2]}) / ${xs[1]} || ${xs[0]} < (lab__min - ${xs[2]}) / ${xs[1]}) goto lab_bail;`, `${d}${v} = ${xs[0]} * ${xs[1]} + ${xs[2]};`);
              return v;
            }
            if (i64[1].endsWith("v")) {
              i64vUsed = true;
              const v = temp("i64");
              pre.push(`${d}if (lab__i64_${i64[1]}(${xs[0]}, ${xs[1]}, &${v})) goto lab_bail;`);
              return v;
            }
            const c = ({ eq: `(${xs[0]} == ${xs[1]})`, less: `(${xs[0]} < ${xs[1]})`, add: `lab__i64_add(${xs[0]}, ${xs[1]})`, sub: `lab__i64_sub(${xs[0]}, ${xs[1]})`, and: `(${xs[0]} & ${xs[1]})`, mod: `(((${xs[0]} % ${xs[1]}) + ${xs[1]}) % ${xs[1]})`, shr: `(${xs[0]} >> ${xs[1]})`, toNumber: `((double)${xs[0]})`, sum: `(${xs[0]} + ${xs[1]})`, diff: `(${xs[0]} - ${xs[1]})`, box: `LAB_SMALL(${xs[0]})`, unbox: `LAB_VAL(${xs[0]})`, small: `LAB_IS_SMALL(${xs[0]})`, start: `lab__i64_near(${xs[0]}, 61)`, stride: `lab__i64_near(${xs[0]}, 31)`, lit: xs[0], walkIn: `lab__walk_in((int64_t)${xs[0]}.n, ${xs[1]}, ${xs[2]}, ${xs[3]})` } as Record<string, string>)[i64[1]];
            if (!gone.length) return c;
            const v = stated(c, rtType(e.fn), pre, d);
            pre.push(...gone.map((j) => `${d}${drop(f.locals[j], local(j))}`));
            return v;
          }
          // A column read (C60 c2b) borrows its array and index, as a field
          // read borrows its record: no count taken and given back per read,
          // and a local not used after is dropped once the read is made.
          const colRead = COL_FN.exec(e.fn);
          if (colRead && (colRead[1] === "length" || colRead[2] !== undefined)) {
            arrayFns.add(e.fn);
            // A loop's count (C207e) as the index: small, so lent as it is.
            const boxed = (a: SExpr) => a.k === "rt" && a.fn === "i64.box" && a.args[0].k === "local";
            if (!e.args.every((a) => a.k === "local" || boxed(a))) {
              // Given, not lent: held in temps and dropped after the read.
              const ts = e.args.map((a) => typeOf(a, f.locals));
              const xs = args(e.args, pre, d, after).map((x, k) => (counted(ts[k]) ? stated(x, ts[k], pre, d) : x));
              const v = stated(`${cName(e.fn)}(${xs.join(", ")})`, rtType(e.fn), pre, d);
              xs.forEach((x, k) => counted(ts[k]) && pre.push(`${d}${drop(ts[k], x)}`));
              return v;
            }
            const is = e.args.map((a) => (a.k === "local" ? a.i : -1));
            const gone = is.filter((j, k) => j >= 0 && isCounted(j) && !after.has(j) && !is.slice(k + 1).includes(j));
            const c = `${cName(e.fn)}(${e.args.map((a) => (a.k === "local" ? local(a.i) : `LAB_SMALL(${local(((a as SExpr & { k: "rt" }).args[0] as SExpr & { k: "local" }).i)})`)).join(", ")})`;
            if (!gone.length) return c;
            const v = stated(c, rtType(e.fn), pre, d);
            pre.push(...[...new Set(gone)].map((j) => `${d}${drop(f.locals[j], local(j))}`));
            return v;
          }
          // An item read from an array in a local (C207g): the array lent,
          // as a column read is, not dup'd for the read and dropped in it;
          // dropped once here when the local isn't used after.
          const get = ARRAY_FN.exec(e.fn);
          // And its length (C207r), the array lent the same way.
          // An item at (C58l), no answer past the end: lent only while the
          // array is used after, so that no path has it to drop.
          if ((get?.[1] === "get" || get?.[1] === "length" || (get?.[1] === "at" && e.args[0].k === "local" && (!isCounted(e.args[0].i) || after.has(e.args[0].i)))) && e.args[0].k === "local") {
            const j = e.args[0].i;
            // The position checked here, so that a read past the end leaves
            // at once and the others ask nothing of lab_st (fannkuch).
            // (A get's position is known to be inside.)
            if ((get[1] === "at" || (get[1] === "get" && open.has(j) && (!isCounted(j) || after.has(j)))) && !lowered.int32) {
              const fn = `array.${open.has(j) ? "itemOpen" : "itemb"}.a${get[2]}`, t = rtType(e.fn);
              arrayFns.add(fn);
              let k = index(e.args[1], pre, d, after);
              if (!/^(p\d+|l\d+|INT64_C\(-?\d+\))$/.test(k)) { const v = temp("i64"); pre.push(`${d}${v} = ${k};`); k = v; }
              if (get[1] === "at") pre.push(`${d}if (LAB_RARE((uint64_t)${k} >= ${local(j)}.n)) {`, ...none(d + "  ", after), `${d}}`);
              return stated(`${cName(fn)}(${[local(j), ...(open.has(j) ? [`o${j}`] : []), k].join(", ")})`, t, pre, d);
            }
            const fb = `array.${get[1] === "get" ? "getb" : get[1] === "at" ? "atb" : "lengthb"}.a${get[2]}`;
            arrayFns.add(fb);
            const kx = get[1] !== "length" ? args([e.args[1]], pre, d, after) : [];
            const c = `${cName(fb)}(${[local(j), ...kx].join(", ")})`;
            if (get[1] === "at") return checked(c, rtType(e.fn), pre, d, after);
            if (!isCounted(j) || after.has(j)) return c;
            const v = stated(c, rtType(e.fn), pre, d);
            pre.push(`${d}${drop(f.locals[j], local(j))}`);
            return v;
          }
          const put = get?.[1] === "replaceAt" ? putOpen(e, pre, d, after) : null;
          if (put) return put;
          // A value read from a table in a local, the same way (round 13
          // P5: pond's food read at every cell around every fish, on 4
          // threads, changed the floor's shared count atomically each time).
          const tat = TABLE_FN.exec(e.fn);
          if (tat?.[1] === "at" && e.args[0].k === "local" && (!isCounted(e.args[0].i) || after.has(e.args[0].i))) {
            const fb = `table.atb.t${tat[2]}`;
            arrayFns.add(fb);
            const kx = args([e.args[1]], pre, d, after);
            return checked(`${cName(fb)}(${[local(e.args[0].i), ...kx].join(", ")})`, rtType(e.fn), pre, d, after);
          }
          (ARRAY_FN.test(e.fn) || TABLE_FN.test(e.fn) ? arrayFns : rts).add(e.fn);
          const c = `${cName(e.fn)}(${args(e.args, pre, d, after).join(", ")})`;
          return !COL_FN.test(e.fn) && runtime(e.fn).partial ? checked(c, rtType(e.fn), pre, d, after) : stated(c, rtType(e.fn), pre, d);
        }
        // The console and files: a Unit's call is a statement; one that
        // fails has set lab_st to 2, with the reason.
        case "world": {
          rts.add(`world.${e.op}`);
          const c = `${cName(`world.${e.op}`)}(${args(e.args, pre, d, after).join(", ")})`;
          const unit = isRecord(e.t) && !e.t.fields.length;
          if (!unit) return e.aborts ? checked(c, e.t, pre, d, after) : stated(c, e.t, pre, d);
          pre.push(`${d}${c};`, ...(e.aborts ? [`${d}if (lab_st) {`, ...out(d + "  ", after), `${d}}`] : []));
          return zero(e.t);
        }
        // The reason goes in lab_reason, then out with status 2; another
        // operation that never returns (C34) is in lab_reason as a cell of
        // its effect's type, with status 2 + its number.
        case "abort": {
          const r = ex(e.reason, pre, d, after);
          pre.push(`${d}lab_reason = ${r};`, `${d}lab_st = ${2 + (e.esc ?? 0)};`, ...out(d, after));
          return "0";
        }
        case "local": if (after.has(e.i)) notes?.again.add(e); return isCounted(e.i) && after.has(e.i) ? dup(f.locals[e.i], local(e.i)) : local(e.i);
        case "let": {
          const rest = moved(e, pre, d, after);
          if (rest) return ex(rest, pre, d, after);
          const raw = aliased(e);
          if (raw) { pre.push(`${d}${local(e.i)} = ${raw};`); return ex(e.body, pre, d, after); }
          if (peeked(e, pre, d, after)) return ex(e.body, pre, d, after);
          const body = free(e.body);
          pre.push(`${d}${local(e.i)} = ${ex(e.value, pre, d, union(after, without(body, e.i)))};`);
          if (isCounted(e.i) && !body.has(e.i) && !after.has(e.i)) pre.push(`${d}${drop(f.locals[e.i], local(e.i))}`);
          return ex(e.body, pre, d, after);
        }
        case "if": case "case": case "attempt": case "budget": case "handle": case "released": {
          const t = temp(e.k === "case" ? e.result : e.t);
          pre.push(...block(e, { set: t }, d, after));
          return t;
        }
        case "make": {
          const xs = args(movedOut(e.args, pre, d, after), pre, d, after);
          if (!e.t.mutable) return `((${ty(e.t)}){ ${xs.join(", ") || "0"} })`;
          const v = temp(e.t), n = sname.get(e.t.key)!;
          pre.push(`${d}${v} = ${noted(`lab_new(sizeof(${n}), ${tnum.get(e.t.key)}, 0)`)};`, ...xs.map((x, k) => `${d}((${n} *)${v})->f${k} = ${x};`));
          return v;
        }
        case "get": {
          // A page's cell read is noted, for the part reading it (readsC).
          const touch = keeps && e.t.mutable && e.t.key.startsWith("cell:");
          // A file's Bytes's list (C350): made from its bytes when first read.
          if (rawBytes && e.t.key === BYTES_T) return borrow(e.rec, e.t.fields[e.i].t, (r) => `lab__bytes_list(${r}.f${e.i})`, pre, d, after);
          return borrow(e.rec, e.t.fields[e.i].t, (r) => (e.t.mutable ? `((${sname.get(e.t.key)} *)${touch ? `lab_touch(${r})` : r})->f${e.i}` : `${r}.f${e.i}`), pre, d, after);
        }
        case "new": {
          const c = e.t.cases[e.c];
          if (!c.fields.length) return `(&${cname(e.t, e.c)})`;
          const laid = laidOut(e);
          if (laid) return laid;
          const xs = args(e.args, pre, d, after);
          if (stackOf(e.t)) return noted(`lab_stack_push(${xs[1]}, ${xs[0]}, ${tnum.get(e.t.key)})`);
          const v = temp(e.t), n = cname(e.t, e.c);
          const r = tokens.findLast((x) => x.alive && x.fields === layout(c.fields));
          const cell = `lab_new(sizeof(${n}), ${tnum.get(e.t.key)}, ${e.c})`, made = `${v} = ${noted(r && notes ? `(lab__nt_why = 6, ${cell})` : cell)};`;
          if (r) { r.alive = false; r.used = true; }
          pre.push(r ? `${d}if (${r.v}) { ${v} = ${r.v}; ${v}->type = ${tnum.get(e.t.key)}; ${v}->tag = ${e.c}; } else ${made}` : `${d}${made}`, ...xs.map((x, k) => `${d}((${n} *)${v})->f${k} = ${x};`));
          return v;
        }
        // A written list (L181b): its items in order, then a cell for each
        // from the last, onto the empty case.
        case "list": {
          const laid = laidOut(e);
          if (laid) return laid;
          const xs = args(e.items, pre, d, after), c = e.t.cases[e.c], n = cname(e.t, e.c), v = temp(e.t);
          pre.push(`${d}${v} = (&${cname(e.t, e.t.cases.findIndex((x) => !x.fields.length))});`);
          const cell = temp(e.t);
          for (let k = xs.length - 1; k >= 0; k--) {
            pre.push(`${d}${cell} = ${noted(`lab_new(sizeof(${n}), ${tnum.get(e.t.key)}, ${e.c})`)}; ${c.fields.map((x, j) => `((${n} *)${cell})->f${j} = ${x.t === e.t ? v : xs[k]};`).join(" ")} ${v} = ${cell};`);
          }
          return v;
        }
        case "field": {
          if (stackOf(e.t)) {
            // Outside an arm that takes it apart (a copy reading its stack
            // lent): the top, or a copy of the rest.
            if (e.i === 1) return borrow(e.rec, e.t, (r) => `lab_stack_below(${r}, ${tnum.get(e.t.key)})`, pre, d, after, true);
            return borrow(e.rec, e.t.cases[e.c].fields[0].t, (r) => `((lab_stack *)${r})->it[((lab_stack *)${r})->n - 1]`, pre, d, after);
          }
          return borrow(e.rec, e.t.cases[e.c].fields[e.i].t, (r) => sized(e.t, e.c, e.i, `((${cname(e.t, e.c)} *)${r})->f${e.i}`), pre, d, after);
        }
        case "tag": return borrow(e.rec, "i32", (r) => `(int32_t)${r}->tag`, pre, d, after);
        case "call": {
          const ps = lent.get(e.fn);
          if (once.has(e.fn) && threads) {
            const v = temp(funcs[e.fn].result);
            if (isArray(funcs[e.fn].result)) pre.push(`${d}{ ${ty(funcs[e.fn].result)} *lab__p = __atomic_load_n(&lab_m${e.fn}, __ATOMIC_ACQUIRE); ${v} = lab__p ? *lab__p : lab_m${e.fn}_make(); }`);
            else pre.push(`${d}${v} = __atomic_load_n(&lab_m${e.fn}, __ATOMIC_ACQUIRE);`, `${d}if (!${v}) ${v} = lab_m${e.fn}_make();`);
            return v;
          }
          if (once.has(e.fn)) {
            const m = `lab_m${e.fn}`, t = funcs[e.fn].result, v = temp(t);
            pre.push(`${d}if (!${m}_has) { ${m} = ${names.get(e.fn)}(); ${m}_has = 1; }`, `${d}${v} = ${counted(t) ? dup(t, m) : m};`);
            return v;
          }
          if (!ps) {
            const c = `${names.get(e.fn)}(${args(e.args, pre, d, after).join(", ")})`;
            notes?.calls.push({ f, to: e.fn, args: e.args });
            return funcs[e.fn].partial ? checked(c, funcs[e.fn].result, pre, d, after) : stated(c, funcs[e.fn].result, pre, d);
          }
          // Lent inputs (C94): a local still used after the call, or one
          // lent to this function, goes as it is; any other value is held
          // through the call and dropped after it.
          const as = (a: SExpr) => a.k === "local" && (!isCounted(a.i) || after.has(a.i));
          const xs = args(e.args.map((a, k) => (ps.has(k) && as(a) ? { k: "num", v: 0 } as SExpr : a)), pre, d, after);
          const held: { t: LType; v: string }[] = [];
          e.args.forEach((a, k) => {
            if (!ps.has(k)) return;
            if (as(a)) { xs[k] = local((a as Extract<SExpr, { k: "local" }>).i); return; }
            const v = temp(funcs[e.fn].params[k]);
            pre.push(`${d}${v} = ${xs[k]};`);
            // A lent item read (peeked) held through the call is its flag's.
            const fl = a.k === "local" ? flagged.get(local(a.i)) : undefined;
            if (fl) flagged.set(v, fl);
            xs[k] = v;
            held.push({ t: funcs[e.fn].params[k], v });
          });
          pending.push(...held);
          const c = `${bnames.get(e.fn)}(${xs.join(", ")})`;
          notes?.calls.push({ f, to: e.fn, args: e.args });
          const r = funcs[e.fn].partial ? checked(c, funcs[e.fn].result, pre, d, after) : stated(c, funcs[e.fn].result, pre, d);
          pending.splice(pending.length - held.length);
          for (const h of held) pre.push(`${d}${drop(h.t, h.v)}`);
          return r;
        }
        case "closure": {
          const s = shapes[e.shape], n = shapeName.get(e.shape)!;
          const xs = args(e.caps, pre, d, after);
          const v = temp(s.t);
          const room = inFrame.has(e) ? `fr${temps++}` : null;
          if (room) decls.push(`  ${n} ${room};`);
          pre.push(room ? `${d}${v} = lab_framed(&${room}, ${tnum.get(`shape ${e.shape}`)});` : `${d}${v} = ${noted(`lab_new(sizeof(${n}), ${tnum.get(`shape ${e.shape}`)}, 0)`)};`, `${d}((${n} *)${v})->code = (void (*)(void))${names.get(e.fn)};`, ...(derived.has(s.t.key) ? [`${d}((${n} *)${v})->d = ${e.d !== undefined ? `(void (*)(void))${names.get(e.d)}` : "0"};`] : []), ...xs.map((x, k) => `${d}((${n} *)${v})->c${k} = ${x};`));
          return v;
        }
        case "cap": return borrow({ k: "local", i: 0 }, shapes[e.shape].caps[e.i], (r) => `((${shapeName.get(e.shape)} *)${r})->c${e.i}`, pre, d, after);
        case "apply": {
          // The closure goes to its own code, which owns it, as its first input.
          const [fn, ...xs] = args([e.fn, ...e.args], pre, d, after);
          const t = temp(e.t);
          pre.push(`${d}${t} = ${fn};`);
          const c = `((${fname.get(e.t.key)})((lab_closure *)${t})->code)(${[t, ...xs].join(", ")})`;
          return e.t.partial ? checked(c, e.t.result, pre, d, after) : stated(c, e.t.result, pre, d);
        }
        case "fail": pre.push(...none(d, after)); return "0";
        case "zero": if (e.none) pre.push(`${d}lab_none = 1;`); return zero(e.t);
        case "set": {
          // The box is borrowed; what it held is dropped.
          const n = sname.get(e.t.key)!, ft = e.t.fields[e.i].t;
          const box = ex(e.rec, pre, d, union(after, free(e.value), free(e.then)));
          const b = temp(e.t);
          pre.push(`${d}${b} = ${box};`);
          pending.push({ t: e.t, v: b });
          const v = ex(e.value, pre, d, union(after, free(e.then)));
          pending.pop();
          if (counted(ft)) { const old = temp(ft); pre.push(`${d}${old} = ((${n} *)${b})->f${e.i};`, `${d}((${n} *)${b})->f${e.i} = ${v};`, `${d}${drop(ft, old)}`); }
          else pre.push(`${d}((${n} *)${b})->f${e.i} = ${v};`);
          if (keeps && e.t.key.startsWith("cell:")) pre.push(`${d}lab_wrote(${b});`);
          pre.push(`${d}${drop(e.t, b)}`);
          return ex(e.then, pre, d, after);
        }
        case "op": {
          const xs = args(e.args, pre, d, after);
          if (INFIX[e.op]) return `(${xs[0]} ${INFIX[e.op]} ${xs[1]})`;
          if (e.op === "neg") return `(-${xs[0]})`;
          if (e.op === "not") return `(!${xs[0]})`;
          if (e.op === "float32") return `((double)(float)${xs[0]})`;
          if (e.op === "mod") return `lab_mod(${xs.join(", ")})`;
          if (e.op === "stop") return `lab_stop(${xs[0]})`;
          if (e.op === "itof") return `((double)${xs[0]})`;
          // A 32-bit machine word (C150f): wrapping, compared unsigned.
          if (UOPS[e.op]) return `((int32_t)((uint32_t)${xs[0]} ${UOPS[e.op]} (uint32_t)${xs[1]}))`;
          if (e.op === "uneg") return `((int32_t)(0u - (uint32_t)${xs[0]}))`;
          if (e.op === "uless") return `((uint32_t)${xs[0]} < (uint32_t)${xs[1]})`;
          // And a 64-bit one (C150h).
          if (U64OPS[e.op]) return `((int64_t)((uint64_t)${xs[0]} ${U64OPS[e.op]} (uint64_t)${xs[1]}))`;
          if (e.op === "u64neg") return `((int64_t)(0u - (uint64_t)${xs[0]}))`;
          if (e.op === "u64less") return `((uint64_t)${xs[0]} < (uint64_t)${xs[1]})`;
          if (INT32_C[e.op]) { int32Used.add(e.op); return `lab_${e.op}(${xs.join(", ")})`; }
          if (OPS[e.op].t === "int32") throw new Error(`an Int's ${e.op} in 32 bits isn't in C yet`);
          return `${LIBM[e.op] ?? LIBRARY[e.op]}(${xs.join(", ")})`;
        }
        default: throw new Error(`${e.k} in C comes with NATIVE.md's stage N4`);
      }
    }

    // Statements that end by returning e's value, or setting a variable to it.
    // An arm that reads its case's fields into locals and then no longer
    // needs the cell: if nothing else holds the cell, its fields move into
    // the locals (no dup now, no drop when it goes) and the cell is freed
    // with the fields nobody took dropped by type, not by lab_fields; if
    // it's shared, the fields are dup'd and the cell loses one count.
    // Perceus's drop specialization (Reinking, Xie, de Moura and Leijen,
    // PLDI 2021). And the cell itself goes to the arm's first new cell
    // with the same fields, if every way through makes one or frees it
    // (Lean 4's reset and reuse: Ullrich and de Moura, IFL 2019).
    function takeApart(a: SExpr, s: number, t: DType, c: number, after: Set<number>, d: string, rest: (b: SExpr) => string[]): string[] | null {
      const reads: { i: number; f: number }[] = [];
      let body = a;
      while (body.k === "let" && body.value.k === "field" && body.value.rec.k === "local" && body.value.rec.i === s && body.value.c === c) {
        reads.push({ i: body.i, f: body.value.i });
        body = body.body;
      }
      // Fields read later in the arm (a function written in the lowering
      // reads them where it uses them) are read into locals here too.
      const later = walk(body).filter((x): x is Extract<SExpr, { k: "field" }> => x.k === "field" && x.rec.k === "local" && x.rec.i === s);
      if (later.some((x) => x.c !== c)) return null;
      if (later.length) {
        const into = new Map<number, number>();
        for (const x of later) {
          if (into.has(x.i)) continue;
          const j = f.locals.push(t.cases[c].fields[x.i].t) - 1;
          decls.push(`  ${ty(f.locals[j])} ${local(j)};`);
          into.set(x.i, j);
          reads.push({ i: j, f: x.i });
        }
        const swap = (x: SExpr): SExpr => (x.k === "field" && x.rec.k === "local" && x.rec.i === s ? { k: "local", i: into.get(x.i)! } : mapKids(x, swap));
        body = swap(body);
      }
      if (!reads.length || free(body).has(s) || new Set(reads.map((r) => r.f)).size < reads.length) return null;
      const used = union(free(body), after);
      if (stackOf(t)) {
        // A fold's stack: its top popped, the stack itself the rest (no
        // cell freed, so none to give away); shared, a copy without it.
        const vt = t.cases[c].fields[0].t, at = `((lab_stack *)${local(s)})`;
        const top = reads.find((r) => r.f === 0), below = reads.find((r) => r.f === 1);
        const keepTop = top && used.has(top.i), keepBelow = below && used.has(below.i);
        return [
          `${d}if (${local(s)}->rc == 1) {`,
          keepTop ? `${d}  ${local(top!.i)} = ${at}->it[--${at}->n];` : `${d}  ${drop(vt, `${at}->it[--${at}->n]`)}`,
          `${d}  ${local(s)}->tag = ${at}->n != 0;`,
          keepBelow ? `${d}  ${local(below!.i)} = ${local(s)};` : `${d}  lab_drop(${local(s)});`,
          `${d}} else {`,
          ...(keepTop ? [`${d}  ${local(top!.i)} = ${dup(vt, `${at}->it[${at}->n - 1]`)};`] : []),
          ...(keepBelow ? [`${d}  ${local(below!.i)} = lab_stack_below(${local(s)}, ${tnum.get(t.key)});`] : []),
          `${d}  lab_drop(${local(s)});`,
          `${d}}`,
          ...rest(body),
        ];
      }
      const n = cname(t, c), fields = t.cases[c].fields;
      const at = (k: number) => sized(t, c, k, `((${n} *)${local(s)})->f${k}`);
      const kept = reads.filter((r) => used.has(r.i) || !counted(f.locals[r.i]));
      const moved = new Set(kept.map((r) => r.f));
      // The rest with the cell to give away; if some way through neither
      // used nor freed it, the rest again without.
      const r = { v: `r${temps++}`, fields: layout(fields), alive: true, used: false };
      if (!walk(body).some((x) => x.k === "new" && x.t.cases[x.c].fields.length && layout(x.t.cases[x.c].fields) === r.fields)) r.alive = false;
      const was = tokens.map((x) => [x.alive, x.used]);
      tokens.push(r);
      let lines = rest(body);
      tokens.pop();
      if (r.alive) {
        tokens.forEach((x, k) => ([x.alive, x.used] = was[k]));
        // Not given this time: what the first try did with it is undone
        // (a way out had freed it, so the cell was kept and leaked; C101).
        r.alive = false;
        r.used = false;
        lines = rest(body);
      }
      const give = !r.alive && r.used;
      if (give) decls.push(`  lab_cell * ${r.v};`);
      return [
        `${d}if (${local(s)}->rc == 1) {`,
        ...kept.map((r) => `${d}  ${local(r.i)} = ${at(r.f)};`),
        ...fields.flatMap((x, k) => (moved.has(k) || !counted(x.t) ? [] : [`${d}  ${drop(x.t, at(k))}`])),
        give ? `${d}  ${r.v} = ${local(s)};` : `${d}  lab_free(${local(s)});`,
        `${d}} else {`,
        ...kept.map((r) => `${d}  ${local(r.i)} = ${dup(f.locals[r.i], at(r.f))};`),
        threads ? `${d}  lab_drop(${local(s)});` : `${d}  if (${local(s)}->rc) ${local(s)}->rc--;`,
        ...(give ? [`${d}  ${r.v} = 0;`] : []),
        `${d}}`,
        ...lines,
      ];
    }
    function block(e: SExpr, to: { set: string } | "return", d: string, after: Set<number>): string[] {
      const pre: string[] = [];
      const give = (x: string) => (to === "return" ? `${d}return ${x};` : `${d}${to.set} = ${x};`);
      // A label inside may be gone to after a cell given away is used:
      // it's freed first.
      if ((e.k === "attempt" || e.k === "budget" || e.k === "handle") && tokens.some((x) => x.alive)) {
        const gone = letGo(tokens, d);
        tokens.forEach((x) => (x.alive = false));
        return [...gone, ...block(e, to, d, after)];
      }
      if (e.k === "let") {
        const rest = moved(e, pre, d, after);
        if (rest) return [...pre, ...block(rest, to, d, after)];
        const raw = aliased(e);
        if (raw) return [`${d}${local(e.i)} = ${raw};`, ...block(e.body, to, d, after)];
        if (peeked(e, pre, d, after)) return [...pre, ...block(e.body, to, d, after)];
        const body = free(e.body);
        pre.push(`${d}${local(e.i)} = ${ex(e.value, pre, d, union(after, without(body, e.i)))};`);
        if (isCounted(e.i) && !body.has(e.i) && !after.has(e.i)) pre.push(`${d}${drop(f.locals[e.i], local(e.i))}`);
        return [...pre, ...block(e.body, to, d, after)];
      }
      if (e.k === "if") {
        const live = union(after, free(e.then), free(e.else));
        const c = ex(e.cond, pre, d, live);
        const [then, other] = branches([() => block(e.then, to, d + "  ", after), () => block(e.else, to, d + "  ", after)], d + "  ");
        return [
          ...pre, `${d}if (${c}) {`, ...drops(live, free(e.then), after, d + "  "), ...then,
          `${d}} else {`, ...drops(live, free(e.else), after, d + "  "), ...other, `${d}}`,
        ];
      }
      if (e.k === "case") {
        const arms = e.arms.map((a) => (a ? free(a) : new Set<number>()));
        const live = union(after, ...arms);
        const s = ex(e.scrut, pre, d, without(live, e.s));
        if (s !== local(e.s)) pre.push(`${d}${local(e.s)} = ${s};`);
        const inLive = union(live, isCounted(e.s) ? new Set([e.s]) : new Set());
        pre.push(`${d}switch (${local(e.s)}->tag) {`);
        const js = e.arms.flatMap((a, j) => (a ? [j] : []));
        const bodies = branches(js.map((j) => () => {
          const a = e.arms[j]!, go = (b: SExpr) => block(b, to, d + "  ", after);
          return (isCounted(e.s) && !after.has(e.s) ? takeApart(a, e.s, e.t, j, after, d + "  ", go) : null) ?? go(a);
        }), d + "  ");
        js.forEach((j, k) => {
          // A fold's stack done with goes back to be the next fold's.
          const gone = drops(inLive, arms[j], after, d + "  ").map((x) => (stackOf(e.t) && j === 0 && x.trim() === `lab_drop(${local(e.s)});` ? x.replace("lab_drop(", "lab_stack_done(") : x));
          pre.push(`${d}case ${j}: { // ${e.t.cases[j].name}`, ...gone, ...bodies[k], ...(to === "return" ? [] : [`${d}  break;`]), `${d}}`);
        });
        pre.push(`${d}default: abort();`, `${d}}`);
        return pre;
      }
      if (e.k === "fail") return none(d, after);
      if (e.k === "abort") { ex(e, pre, d, after); return pre; }
      if (e.k === "handle") {
        // As an attempt for status 2 (no answer goes on out): the fuel back
        // as it was when the handler started, as the evaluator does, and
        // the reason the arm's.
        const keep = union(after, without(free(e.arm), e.reason));
        const done = `L${labels++}`;
        const lines: string[] = fuel ? [`${d}${local(e.save)} = lab_fuel;`] : [];
        let label = "";
        // On with an answer: what only the arm would use goes (I151; it
        // was kept, a list the arm read never freed).
        const armOnly = drops(keep, new Set(), after, d);
        within(keep, (l) => {
          label = l;
          const v = ex(e.body, lines, d, keep);
          if (!armOnly.length) { lines.push(give(v)); return; }
          const given = temp(e.t);
          lines.push(`${d}${given} = ${v};`, ...armOnly, give(given));
        });
        if (to !== "return") lines.push(`${d}goto ${done};`);
        lines.push(...at(d, label), `${d}if (lab_st != ${2 + (e.esc ?? 0)}) {`, ...out(d + "  ", keep), `${d}}`, ...(fuel ? [`${d}lab_fuel = ${local(e.save)};`] : []));
        lines.push(`${d}lab_st = 0;`, `${d}${local(e.reason)} = lab_reason;`, `${d}lab_reason = 0;`);
        lines.push(...drops(keep, free(e.arm), after, d), ...block(e.arm, to, d, after));
        if (to !== "return") lines.push(`${d}${done}:;`);
        return [...pre, ...lines];
      }
      if (e.k === "released") {
        // A handler's release (L213a6): the body; then the release, and its
        // answer. Ended with no answer or an Abort (any status), the
        // release runs with the status put aside, then out as before.
        const keep = union(after, free(e.release));
        const done = `L${labels++}`, given = temp(e.t), st = temp("i32"), why = temp("text");
        const lines: string[] = [];
        let label = "";
        within(keep, (l) => {
          label = l;
          lines.push(`${d}${given} = ${ex(e.body, lines, d, keep)};`);
        });
        lines.push(...block(e.release, { set: temp(typeOf(e.release, f.locals)) }, d, union(after, new Set())), give(given));
        if (to !== "return") lines.push(`${d}goto ${done};`);
        lines.push(...at(d, label), `${d}${st} = lab_st;`, `${d}${why} = lab_reason;`, `${d}lab_st = 0;`);
        lines.push(...block(e.release, { set: temp(typeOf(e.release, f.locals)) }, d, after));
        lines.push(`${d}lab_st = ${st};`, `${d}lab_reason = ${why};`, ...out(d, after));
        if (to !== "return") lines.push(`${d}${done}:;`);
        return [...pre, ...lines];
      }
      if (e.k === "attempt" && lowered.int32) {
        // The plain profile's search (C166): no answer inside is the flag
        // lab_none, saved and cleared around the body, as a shader's.
        const was = temp("i32"), got = temp("i32");
        const lines = [`${d}${was} = lab_none;`, `${d}lab_none = 0;`];
        lines.push(`${d}${local(e.res)} = ${ex(e.body, lines, d, union(after, free(e.ok), free(e.otherwise)))};`);
        lines.push(`${d}${got} = lab_none;`, `${d}lab_none = ${was};`, `${d}if (${got}) {`, ...block(e.otherwise, to, d + "  ", after), `${d}} else {`, ...block(e.ok, to, d + "  ", after), `${d}}`);
        return [...pre, ...lines];
      }
      if (e.k === "attempt" || (e.k === "budget" && fails(e.body, funcs))) {
        // body; then ok with its answer, or with none (status 1), otherwise.
        // A budget is one whose body runs on its own fuel.
        const budget = e.k === "budget" ? { s: temp("f64"), n: e.n } : null;
        const res = e.k === "attempt" ? e.res : -1;
        const keep = union(after, free(e.otherwise));
        const okFree = e.k === "attempt" ? without(free(e.ok), res) : new Set<number>();
        const done = `L${labels++}`;
        const lines: string[] = [];
        let label = "", given = "";
        if (budget) lines.push(`${d}${budget.s} = lab_fuel;`, `${d}lab_fuel = ${num(budget.n)};`);
        within(keep, (l) => {
          label = l;
          const v = ex(e.body, lines, d, union(keep, okFree));
          if (budget) lines.push(`${d}lab_fuel = ${budget.s};`);
          // A body that always leaves (`fail`, or one that stops) has no answer to
          // set: its "0" isn't a value of every type (an Array's is a struct).
          if (/^\s*(goto \w+|return\b[^;]*);$/.test(lines[lines.length - 1] ?? "")) { if (e.k !== "attempt") given = zero(typeOf(e.body, f.locals)); }
          else if (e.k === "attempt") lines.push(`${d}${local(res)} = ${v};`);
          else { given = temp(typeOf(e.body, f.locals)); lines.push(`${d}${given} = ${v};`); }
        });
        const sure = !unsure.has(label), mark = ` //${label}`;
        for (let j = lines.length - 1; j >= 0; j--) if (lines[j].endsWith(mark)) { if (sure) lines.splice(j, 1); else lines[j] = lines[j].slice(0, -mark.length); }
        // On with an answer: what only otherwise would use goes.
        lines.push(...drops(free(e.otherwise), okFree, after, d));
        const okLines = e.k === "attempt" ? block(e.ok, to, d, after) : [give(given)];
        lines.push(...okLines);
        if (to !== "return") lines.push(`${d}goto ${done};`);
        lines.push(...at(d, label), ...(budget ? [`${d}lab_fuel = ${budget.s};`] : []));
        // With the fuel run out, no answer is no answer out here too: the
        // whole `with fuel` has none (SPEC 5.6, I3025), as on WebAssembly.
        const spent = fuel && e.k === "attempt" && (f.partial || targets.length) ? " || lab_fuel < 0" : "";
        if (!sure) lines.push(`${d}if (lab_st != 1${spent}) {`, ...out(d + "  ", keep), `${d}}`, `${d}lab_st = 0;`);
        lines.push(...drops(keep, free(e.otherwise), after, d), ...block(e.otherwise, to, d, after));
        if (to !== "return") lines.push(`${d}${done}:;`);
        return [...pre, ...lines];
      }
      if (e.k === "budget") {
        const s = temp("f64"), t = to === "return" ? temp(e.t) : to.set;
        pre.push(`${d}${s} = lab_fuel;`, `${d}lab_fuel = ${num(e.n)};`, ...block(e.body, { set: t }, d, union(after, free(e.otherwise))));
        pre.push(`${d}if (lab_fuel < 0) {`, ...block(e.otherwise, { set: t }, d + "  ", after), `${d}} else {`, ...drops(free(e.otherwise), new Set(), after, d + "  "), `${d}}`, `${d}lab_fuel = ${s};`);
        return to === "return" ? [...pre, `${d}return ${t};`] : pre;
      }
      if (to === "return" && e.k === "call" && e.fn === i && e.tail) {
        // The loop's next round: every new value computed before any is set.
        const xs = args(e.args, pre, d, after);
        // (One the loop was lent, handed on as it is, is where it was, also
        // where it was read into a temp before the others.)
        const same = (x: string, j: number) => x === `p${j}` || (!isCounted(j) && e.args[j].k === "local" && (e.args[j] as { i: number }).i === j);
        const ts = xs.map((x, j) => (same(x, j) ? null : { t: temp(f.params[j]), x, j }));
        for (const t of ts) if (t) pre.push(`${d}${t.t} = ${t.x};`);
        for (const t of ts) if (t) pre.push(`${d}p${t.j} = ${t.t};`);
        for (const t of ts) if (t && open.has(t.j)) pre.push(`${d}o${t.j} = lab_array_open_a${open.get(t.j)!.a}(p${t.j});`);
        return [...pre, `${d}continue;`];
      }
      // The last call of one of its group (`groups`): every new value
      // computed before any is set.
      if (to === "return" && targets.length === 0 && e.k === "call" && e.tail && slotsOf.has(i) && groups.get(i) === groups.get(e.fn)) {
        notes?.calls.push({ f, to: e.fn, args: e.args });
        const { at, nth } = slotsOf.get(e.fn)!, xs = args(e.args, pre, d, after), ts = xs.map((x, j) => { const v = temp(funcs[e.fn].params[j]); pre.push(`${d}${v} = ${x};`); return v; });
        return [...pre, ...ts.map((v, j) => `${d}in${at[j]} = ${v};`), `${d}lab_next = ${nth};`, `${d}goto lab_again;`];
      }
      // A tail call of something with one answer or none, from one: its
      // status is this function's.
      if (to === "return" && f.partial && targets.length === 0 && ((e.k === "call" && e.tail && funcs[e.fn].partial && !lent.has(e.fn)) || (e.k === "apply" && e.tail && e.t.partial))) {
        if (e.k === "call") notes?.calls.push({ f, to: e.fn, args: e.args });
        const c = e.k === "call"
          ? `${names.get(e.fn)}(${args(e.args, pre, d, after).join(", ")})`
          : (() => { const [fn, ...xs] = args([e.fn, ...e.args], pre, d, after); const t = temp(e.t); pre.push(`${d}${t} = ${fn};`); return `((${fname.get(e.t.key)})((lab_closure *)${t})->code)(${[t, ...xs].join(", ")})`; })();
        return [...pre, `${d}return ${c};`];
      }
      const x = ex(e, pre, d, after);
      return [...pre, give(x)];
    }

    // One from the budget per call, and per round of the loop: running out
    // is no answer, in a function that may have none.
    const spend = (d: string) => (f.spends ? [`${d}lab_fuel -= 1;`, `${d}if (lab_fuel < 0) {`, ...(f.partial ? [...f.params.flatMap((t, j) => (isCounted(j) ? [`${d}  ${drop(t, `p${j}`)}`] : [])), `${d}  lab_st = 1;`] : []), `${d}  return ${zero(f.result)};`, `${d}}`] : []);
    // Inputs the body never reads are dropped as it starts.
    const unread = (d: string) => f.params.map((t, j) => (isCounted(j) && !free(f.body).has(j) ? `${d}${drop(t, `p${j}`)}` : "")).filter(Boolean);
    const body = loops
      ? [...[...open].map(([j, o]) => (arrayFns.add(`array.open.a${o.a}`), `  lab_open_a${o.a} o${j} = lab_array_open_a${o.a}(p${j});`)), "  for (;;) {", ...spend("    "), ...unread("    "), ...block(f.body, "return", "    ", new Set()), "  }"]
      : [...spend("  "), ...unread("  "), ...block(f.body, "return", "  ", new Set())];
    // A round that left the small range, as written (C207i).
    if (f.bail !== undefined && body.some((x) => x.includes("goto lab_bail;"))) body.push("lab_bail:", `  return ${names.get(f.bail)}(${f.params.map((t, j) => (t === "i64" ? `LAB_SMALL(p${j})` : `p${j}`)).join(", ")});`);
    // Only the locals the body uses (the lowering's own for budgets aren't),
    // then not those only ever set.
    const uses = (xs: string[]) => { const words = new Set(body.join("\n").match(/\w+/g)); return xs.filter((x) => words.has(/(\w+);$/.exec(x)![1])); };
    const named = uses(onlySet(body, uses(decls)));
    const s = slotsOf.get(i);
    if (s) {
      s.labels.n = labels;
      const words = new Set(body.join("\n").match(/\w+/g));
      s.text.push(`  // ${f.name.replace(/\n/g, " ")}`, `  case ${s.nth}: {`, ...f.params.flatMap((t, j) => (words.has(`p${j}`) ? [`  ${ty(t)} p${j} = in${s.at[j]};`] : [])), ...named, ...body, "  }");
      const mine = `${header(i)} { return ${s.name}(${[`${s.nth}`, ...s.types.map((t, k) => { const j = s.at.indexOf(k); return j < 0 ? zero(t) : `p${j}`; })].join(", ")}); }`;
      const first = s.nth === 0 ? [`static ${ty(f.result)} ${s.name}(${["int32_t lab_next", ...s.types.map((t, k) => `${ty(t)} in${k}`)].join(", ")});`] : [];
      const last = --s.left.n === 0 ? [`static ${ty(f.result)} ${s.name}(${["int32_t lab_next", ...s.types.map((t, k) => `${ty(t)} in${k}`)].join(", ")}) {`, "  lab_again:", "  switch (lab_next) {", ...s.text, "  }", "  abort(); // no other is called", "}"] : [];
      return [...first, mine, ...last].join("\n");
    }
    const text = [`// ${f.name.replace(/\n/g, " ")}`, `${header(i, !!mine)} {`, ...named, ...body, "}"].join("\n");
    if (!mine) return text;
    // The one the host and closures call: it owns its inputs.
    const ps = f.params.map((_, j) => `p${j}`);
    return [text, `${header(i)} {`, `  ${ty(f.result)} r = ${bnames.get(i)}(${ps.join(", ")});`, ...[...mine].map((j) => `  ${drop(f.params[j], `p${j}`)}`), "  return r;", "}"].join("\n");
  }

  // Locals only ever set (C254, gcc -Wall: set but not used): a setting
  // worked out only for what it does, or gone when it does nothing. Again
  // till none is left, as one gone can leave what it read unread.
  function onlySet(body: string[], decls: string[]): string[] {
    const names = new Set(decls.map((x) => /(\w+);$/.exec(x)![1]));
    // Each line's names, counted once (a text constant's line can be
    // hundreds of KB), and each name's count and lines.
    const tokens = [...names].every((n) => /^[lt]\d+$/.test(n)) ? /\b[lt]\d+\b/g : /\w+/g;
    const words = (l: string) => (l.match(tokens) ?? []).filter((w) => names.has(w));
    const lines = body.map(words), count = new Map<string, number>(), on = new Map<string, number[]>();
    lines.forEach((ws, j) => { for (const w of ws) { count.set(w, (count.get(w) ?? 0) + 1); on.get(w)?.push(j) ?? on.set(w, [j]); } });
    // A call (by name or through a closure's code) stays as a statement,
    // voided where it is inside arithmetic.
    const call = (x: string) => { if (!/^\w+\(/.test(x)) return false; let depth = 0; for (let j = 0; j < x.length; j++) { if (x[j] === "(") depth++; else if (x[j] === ")" && --depth === 0) return j === x.length - 1; } return false; };
    // Each name with a count queued once, again when a line it was on goes.
    const gone = new Set<number>(), work = new Set(count.keys());
    for (const n of work) {
      work.delete(n);
      const at = [...new Set(on.get(n))].filter((j) => !gone.has(j) && lines[j].includes(n));
      if (at.length === 0 || count.get(n) !== at.length) continue;
      const set = new RegExp(`^(\\s*)${n} = (.*);$`), sets = at.map((j) => set.exec(body[j]));
      if (sets.some((m) => !m || /"/.test(m[2]) || lines[at[sets.indexOf(m)]].filter((w) => w === n).length > 1)) continue;
      at.forEach((j, k) => {
        const [, d, x] = sets[k]!;
        for (const w of lines[j]) { count.set(w, count.get(w)! - 1); if (w !== n) work.add(w); }
        // Pure: names, fields, casts and numbers (a small Int's macros too,
        // else LAB_SMALL(…) alone was a statement with no effect, I829).
        // So are C's own functions of a number, which gcc knows (I9088).
        const bare = x.replace(/\b(LAB_SMALL|U?INT64_C|fabs|sqrt|floor)\(/g, "(");
        if (/^[\w\s().*>{}\-+,]*$/.test(bare) && !/[\w)]\s*\(/.test(bare)) { gone.add(j); lines[j] = []; return; }
        body[j] = call(x) ? `${d}${x};` : `${d}(void)(${x});`;
        lines[j] = words(body[j]);
        for (const w of lines[j]) count.set(w, count.get(w)! + 1);
      });
    }
    for (const j of [...gone].sort((a, b) => b - a)) body.splice(j, 1);
    return decls;
  }



  // The type of e's value.
  function typeOf(e: SExpr, locals: LType[]): LType {
    switch (e.k) {
      case "local": return locals[e.i];
      case "bool": case "tag": return "i32";
      case "op": return OPS[e.op].t;
      case "new": case "list": return e.t;
      case "field": return e.t.cases[e.c].fields[e.i].t;
      case "get": return e.t.fields[e.i].t;
      case "make": case "zero": return e.t;
      case "call": return funcs[e.fn].result;
      case "let": case "set": return typeOf(e.k === "let" ? e.body : e.then, locals);
      case "if": case "budget": case "attempt": case "handle": case "released": return e.t;
      case "int": return lowered.int32 ? "int32" : "int";
      case "text": return "text";
      case "rt": return isPerform(e.fn) || isStack(e.fn) || isPark(e.fn) || isPar(e.fn) || isSplit(e.fn) || e.fn === "derived" ? e.host!.t : rtType(e.fn);
      case "world": return e.t;
      case "case": return e.result;
      case "closure": return shapes[e.shape].t;
      case "cap": return shapes[e.shape].caps[e.i];
      case "apply": return e.t.result;
      default: return "f64";
    }
  }

  // A value that stands for none: what a function gives with no answer,
  // and what a box holds before a search sets it.
  function zero(t: LType): string {
    return t === "f64" || t === "i32" || t === "int32" || t === "i64" ? "0" : t === "int" ? "LAB_SMALL(0)" : cell(t) ? "((lab_cell *)0)" : isArray(t) ? `((${ty(t)}){ 0, 0, 0 })` : `((${ty(t)}){ ${(t as RType).fields.map((x) => zero(x.t)).join(", ") || "0"} })`;
  }

  // std's Array (C66b), as in runtime.js and WebAssembly: a view (a
  // counted cell: its buffer, start and length) on a buffer with free room
  // at both ends, which keeps its lowest and highest used slots and owns
  // the items between them. A push writes into the slot past the view's end
  // when no other view has taken it, and copies the view's items (dup'd)
  // into a new buffer otherwise; a view nobody else holds is reused for the
  // longer one. Ersagun's two-ended array list; prior art: deques as ring
  // buffers, gap buffers, Go's slices, and Perceus's reuse of a cell whose
  // count is 1 (Reinking, Xie, de Moura and Leijen, PLDI 2021).
  // std's Table (C63h, docs/design/data/IN-PLACE.md "Step 2 on WebAssembly
  // and C"): Map as a hash table, open addressing with linear probing, its
  // slots malloc'd beside the counted cells of its versions. A put or
  // remove changes it in place when nobody else holds it (Perceus's reuse,
  // as `array.replaceAt`); otherwise the version it was given becomes the
  // change back from the new one, as std.ts's Table in JavaScript (C71), so
  // every version stays a value and a map read again after a change pays
  // only for the changes it walks back over, not a copy. Keys are Ints (hashed by value, or by limbs when big) or Texts
  // (FNV-1a over their bytes); entries come out sorted by compare's order,
  // so its meaning is the sorted Map. Prior art: Knuth's linear probing
  // (TAOCP vol. 3, 6.4); Fowler, Noll and Vo's FNV hash; Reinking, Xie,
  // de Moura and Leijen, Perceus (PLDI 2021); Baker's shallow binding
  // ("Shallow binding makes functional arrays fast", 1991), as Conchon and
  // Filliâtre's persistent arrays (2007).
  function tableUsed(t: TType): boolean {
    return [...arrayFns].some((f) => TABLE_FN.exec(f) && Number(TABLE_FN.exec(f)![2]) === t.index);
  }
  function tableC(t: TType): string[] {
    const fns = [...arrayFns].filter((f) => TABLE_FN.exec(f) && Number(TABLE_FN.exec(f)![2]) === t.index);
    if (!fns.length) return [];
    const i = t.index, T = `lab_Table_t${i}`, S = `lab_Store_t${i}`, tn = tnum.get(`table ${t.key}`)!, V = ty(t.value);
    // A key is an Int, a Text, or a record (a tuple) of them (C63k): its
    // parts in order, `leaves`, hashed, compared and ordered one by one.
    // A part that is data (C243, HASH-KEYS-2026-11-15.md) is walked by its
    // own three helpers (lab__hd0, lab__ed0, lab__cd0, one each data type
    // the key reaches): its case, then its fields.
    const kt = t.keyT, int = kt === "int", K = ty(kt);
    // A Float64 key is one nothing fixes: none is ever made.
    type Leaf = [string, string];
    const reached: DType[] = [];
    const letter = (x: LType): string => {
      if (x === "int" || x === "text" || x === "f64") return x[0];
      if (x === "i32") return "b";
      const d = x as DType;
      let n = reached.findIndex((y) => y.key === d.key);
      if (n < 0) { n = reached.push(d) - 1; d.cases.forEach((c) => c.fields.forEach((f) => leaves(f.t, ""))); }
      return `d${n}`;
    };
    const leaves = (x: LType, at: string): Leaf[] => (isRecord(x) ? x.fields.flatMap((f, j) => leaves(f.t, `${at}.f${j}`)) : [[letter(x), at]]);
    const parts = (at: string) => leaves(kt, at);
    const kinds = new Set(parts("").map(([x]) => ({ i: "int", t: "text", f: "f64", b: "i32" })[x[0]] ?? "data"));
    reached.forEach((d) => d.cases.forEach((c) => c.fields.forEach((f) => leaves(f.t, "").forEach(([x]) => kinds.add(({ i: "int", t: "text", f: "f64", b: "i32" })[x[0]] ?? "data")))));
    // Data's helpers: a case's fields in order, the last one of the same
    // type gone on to (a list's rest) rather than called, so a long list
    // is a loop. `step` gives one field's line, `goes` the step to it.
    const walk = (d: DType, n: number, step: (x: string, at: string) => string, goes: string, end: string) => {
      const arms = d.cases.map((c, j) => {
        const C = cname(d, j);
        const last = c.fields.length - 1, loops = last >= 0 && isData(c.fields[last].t) && (c.fields[last].t as DType).key === d.key;
        const fs = c.fields.flatMap((f, k) => (loops && k === last ? [] : leaves(f.t, `.f${k}`)));
        const lines = fs.map(([x, at]) => step(x, `${C}, ${at}`));
        return lines.length || loops ? `    case ${j}: ${lines.join(" ")}${loops ? ` ${goes.replaceAll("$C", C).replaceAll("$L", `f${last}`)} continue;` : " break;"}` : "";
      }).filter(Boolean);
      return `  for (;;) {\n${arms.length ? `    switch (a->tag) {\n${arms.map((x) => `  ${x}`).join("\n")}\n    }\n` : ""}    return ${end};\n  }`;
    };
    // A field of a case's cell, its struct C and its path at.
    const of = (v: string, ca: string) => { const [C, at] = ca.split(", "); return `((${C} *)${v})->${at.slice(1)}`; };
    const dataHelpers = (cmp: boolean) => reached.flatMap((d, n) => {
      const h = `static uint64_t lab__hd${n}_t${i}(lab_cell *a) {
  uint64_t h = 0;
  for (;;) {
    h = (h ^ a->tag) * 0x100000001b3u;
${walk(d, n, (x, ca) => `h = (h ^ lab__h${x}_t${i}(${of("a", ca)})) * 0x100000001b3u;`, "a = (($C *)a)->$L;", "h").split("\n").slice(1).join("\n")}
}`;
      const e = `static int lab__ed${n}_t${i}(lab_cell *a, lab_cell *b) {
  for (;;) {
    if (a == b) return 1;
    if (a->tag != b->tag) return 0;
${walk(d, n, (x, ca) => `if (!lab__e${x}_t${i}(${of("a", ca)}, ${of("b", ca)})) return 0;`, "a = (($C *)a)->$L; b = (($C *)b)->$L;", "1").split("\n").slice(1).join("\n")}
}`;
      const c = `static int lab__cd${n}_t${i}(lab_cell *a, lab_cell *b) {
  int r;
  for (;;) {
    if (a == b) return 0;
    if (a->tag != b->tag) return a->tag < b->tag ? -1 : 1;
${walk(d, n, (x, ca) => `if ((r = lab__c${x}_t${i}(${of("a", ca)}, ${of("b", ca)}))) return r;`, "a = (($C *)a)->$L; b = (($C *)b)->$L;", "0").split("\n").slice(1).join("\n")}
}`;
      return cmp ? [c] : [h, e];
    });
    const dataProtos = (cmp: boolean) => reached.flatMap((_, n) => (cmp ? [`static int lab__cd${n}_t${i}(lab_cell *a, lab_cell *b);`] : [`static uint64_t lab__hd${n}_t${i}(lab_cell *a);`, `static int lab__ed${n}_t${i}(lab_cell *a, lab_cell *b);`]));
    const dupK = (x: string) => (counted(kt) ? dup(kt, x) : x), dropK = (x: string) => (counted(kt) ? drop(kt, x) : "");
    const dupV = (x: string) => (counted(t.value) ? dup(t.value, x) : x), dropV = (x: string) => (counted(t.value) ? drop(t.value, x) : "");
    const has = (op: string) => arrayFns.has(`table.${op}.t${i}`);
    const leafHelpers = [...(kinds.has("int") ? [`static inline uint64_t lab__hi_t${i}(lab_int k) {
  uint64_t h;
  if (LAB_IS_SMALL(k)) h = (uint64_t)LAB_VAL(k);
  else { lab_big *b = LAB_BIG(k); h = b->neg ? 0x9e3779b97f4a7c15u : 0; for (uint32_t j = 0; j < b->n; j++) h = (h ^ b->d[j]) * 0x100000001b3u; }
  h ^= h >> 30; h *= 0xbf58476d1ce4e5b9u; h ^= h >> 27; h *= 0x94d049bb133111ebu; h ^= h >> 31;
  return h;
}
static inline int lab__ei_t${i}(lab_int a, lab_int b) {
  if (LAB_IS_SMALL(a) || LAB_IS_SMALL(b)) return a == b;
  return LAB_BIG(a)->neg == LAB_BIG(b)->neg && lab__cmp(LAB_BIG(a)->d, LAB_BIG(a)->n, LAB_BIG(b)->d, LAB_BIG(b)->n) == 0;
}`] : []), ...(kinds.has("text") ? [`static inline uint64_t lab__ht_t${i}(lab_cell *k) {
  uint64_t h = 0xcbf29ce484222325u;
  for (uint32_t j = 0; j < LAB_TN(k); j++) h = (h ^ LAB_TB(k)[j]) * 0x100000001b3u;
  return h ^ (h >> 32);
}
static inline int lab__et_t${i}(lab_cell *a, lab_cell *b) { return LAB_TN(a) == LAB_TN(b) && memcmp(LAB_TB(a), LAB_TB(b), LAB_TN(a)) == 0; }`] : []), ...(kinds.has("f64") ? [`static inline uint64_t lab__hf_t${i}(double k) { uint64_t h; k += 0.0; memcpy(&h, &k, 8); return h * 0x9e3779b97f4a7c15u; }
static inline int lab__ef_t${i}(double a, double b) { return a == b; }`] : []), ...(kinds.has("i32") ? [`static inline uint64_t lab__hb_t${i}(int32_t k) { return (uint64_t)(uint32_t)k * 0x9e3779b97f4a7c15u; }
static inline int lab__eb_t${i}(int32_t a, int32_t b) { return a == b; }`] : []), ...dataProtos(false), ...dataHelpers(false)];
    const kn = int ? "Int" : typeof kt === "string" ? kt : isData(kt) ? "data" : "tuple";
    const out = [`// ${t.set ? `Hash set ${i}: ${kn} items` : `Table ${i}: ${kn} keys, ${V} values`}.
${leafHelpers.join("\n")}
static inline uint64_t lab__hash_t${i}(${K} k) {
  uint64_t h = 0;
${parts("k").map(([x, at]) => `  h = (h ^ lab__h${x}_t${i}(${at})) * 0x100000001b3u;`).join("\n")}
  return h ^ (h >> 29);
}
static inline int lab__eq_t${i}(${K} a, ${K} b) {
  return ${parts("").map(([x, at]) => `lab__e${x}_t${i}(a${at}, b${at})`).join(" && ")};
}
// The slot holding k, or the free one where it would go (a removed one
// first), with *found saying which. A table of Int keys starts direct
// (C58m): each key at its own value's slot (k mod cap), so a lookup reads
// one slot, a removed key's slot is free again, and nothing is hashed or
// walked past; a counter's keys (swarm's motes) never meet. The first key
// that would take a slot another holds, or a key past the small Ints,
// makes it hashed (lab__room), for good.
static inline uint32_t lab__find_t${i}(${S} *t, ${K} k, int *found) {${int ? `
  if (t->direct) { uint32_t j = LAB_IS_SMALL(k) ? (uint32_t)LAB_VAL(k) & (t->cap - 1) : 0; *found = LAB_IS_SMALL(k) && t->st[j] == 1 && t->ks[j] == k; return j; }` : ""}
  uint32_t m = t->cap - 1, j = (uint32_t)lab__hash_t${i}(k) & m, free_at = UINT32_MAX;
  for (;; j = (j + 1) & m) {
    if (t->st[j] == 0) { *found = 0; return free_at != UINT32_MAX ? free_at : j; }
    if (t->st[j] == 2) { if (free_at == UINT32_MAX) free_at = j; continue; }
    if (lab__eq_t${i}(t->ks[j], k)) { *found = 1; return j; }
  }
}
static inline ${S} *lab__store_t${i}(uint32_t cap) {
  ${S} *t = malloc(sizeof(${S}));
  if (!t) lab_oom();
  t->n = 0; t->used = 0; t->cap = cap; t->direct = ${int ? 1 : 0};
  t->st = calloc(cap, 1); t->ks = malloc(cap * sizeof(${K})); t->vs = malloc(cap * sizeof(${V}));${notes ? " lab__nt_new((size_t)cap * (1 + sizeof(*t->ks) + sizeof(*t->vs)));" : ""}
  if (!t->st || !t->ks || !t->vs) lab_oom();
  return t;
}
static inline ${T} *lab__made_t${i}(${S} *s) {
  ${T} *t = lab_new(sizeof(${T}), ${tn}, 0);
  t->cur = s; t->next = 0; t->had = 0;
  return t;
}
// Room for one more, at most half used, removed slots counted: the full
// slots moved into twice the room, or the same where at most a quarter
// of it is full. A map whose keys come and go (swarm's motes, born and
// gone each tick) leaves removed slots that a lookup walks past; at 3/4
// they cost swarm's native run 12%.
static inline void lab__grow_t${i}(${S} *t) {
  if ((uint64_t)(t->used + 1) * 2 <= (uint64_t)t->cap) return;
  uint32_t cap = (uint64_t)(t->n + 1) * 4 > t->cap ? t->cap * 2 : t->cap;
  if (cap < t->cap) lab_oom();
  uint8_t *st = t->st; ${K} *ks = t->ks; ${V} *vs = t->vs; uint32_t old = t->cap;
  t->st = calloc(cap, 1); t->ks = malloc(cap * sizeof(${K})); t->vs = malloc(cap * sizeof(${V}));${notes ? " lab__nt_new((size_t)cap * (1 + sizeof(*t->ks) + sizeof(*t->vs)));" : ""}
  if (!t->st || !t->ks || !t->vs) lab_oom();
  t->cap = cap; t->used = t->n;
  for (uint32_t j = 0; j < old; j++) if (st[j] == 1) { int f; uint32_t at = lab__find_t${i}(t, ks[j], &f); t->st[at] = 1; t->ks[at] = ks[j]; t->vs[at] = vs[j]; }
  free(st); free(ks); free(vs);
}
// Where k goes in, or is: a direct table that can't hold it at its own
// slot hashed first, its keys moved as grow moves them (C58m).
static inline uint32_t lab__room_t${i}(${S} *t, ${K} k, int *found) {
  uint32_t j = lab__find_t${i}(t, k, found);${int ? `
  if (t->direct && !*found && (!LAB_IS_SMALL(k) || t->st[j] == 1)) {
    uint8_t *st = t->st; ${K} *ks = t->ks; ${V} *vs = t->vs;
    t->st = calloc(t->cap, 1); t->ks = malloc(t->cap * sizeof(${K})); t->vs = malloc(t->cap * sizeof(${V}));
    if (!t->st || !t->ks || !t->vs) lab_oom();
    t->direct = 0; t->used = t->n;
    for (uint32_t x = 0; x < t->cap; x++) if (st[x] == 1) { int f; uint32_t at = lab__find_t${i}(t, ks[x], &f); t->st[at] = 1; t->ks[at] = ks[x]; t->vs[at] = vs[x]; }
    free(st); free(ks); free(vs);
    j = lab__find_t${i}(t, k, found);
  }` : ""}
  return j;
}
// A key gone from slot j: removed, for a lookup to walk past, or free in
// a direct table, where no lookup walks.
static inline void lab__gone_t${i}(${S} *t, uint32_t j) { if (t->direct) { t->st[j] = 0; t->used--; } else t->st[j] = 2; t->n--; }${threads ? `
// Shared with the threads (lab_shares): the newest version's keys and
// values; an older version is changed when read, so it stays here.
static void lab__share_t${i}(lab_cell *c) {
  ${S} *m = ((${T} *)c)->cur;
  if (!m) { lab_share_no = 1; return; }
  for (uint32_t j = 0; j < m->cap; j++) if (m->st[j] == 1) { ${counted(kt) ? share(kt, "m->ks[j]") : ""} ${counted(t.value) ? share(t.value, "m->vs[j]") : ""} }
}` : ""}
${threads ? `// Its keys and values in a store of this thread's own.
static ${S} *lab__copied_t${i}(${S} *m) {
  ${S} *o = lab__store_t${i}(m->cap);
  o->n = m->n; o->used = m->used; o->direct = m->direct;
  memcpy(o->st, m->st, m->cap);
  for (uint32_t j = 0; j < m->cap; j++) if (m->st[j] == 1) { o->ks[j] = ${dupK("m->ks[j]")}; o->vs[j] = ${dupV("m->vs[j]")}; }
  return o;
}
` : ""}// Make t the newest version (std.ts reroot): undo, from the newest back,
// each change between it and t, each undone one becoming the change that
// redoes it. The newer of two holds no count on the older.
static void lab__reroot_t${i}(${T} *t) {
  if (t->cur) return;
  uint32_t n = 0, room = 16;
  ${T} **path = malloc(room * sizeof *path), *x = t;
  if (!path) lab_oom();
  while (!x->cur) {
    if (n == room) { room *= 2; path = realloc(path, room * sizeof *path); if (!path) lab_oom(); }
    path[n++] = x; x = (${T} *)x->next;
  }${threads ? `
  // The newest is one other threads may be reading (a call's two halves,
  // each given a version of one Map): left as it is, and t, which only
  // this thread holds, given a store of its own with the changes made.
  if ((int32_t)x->h.rc <= 0) {
    ${S} *m = lab__copied_t${i}(x->cur);
    while (n-- > 0) {
      ${T} *y = path[n];
      lab__grow_t${i}(m);
      int f; uint32_t j = y->had ? lab__room_t${i}(m, y->key, &f) : lab__find_t${i}(m, y->key, &f);
      if (y->had && f) { ${dropV("m->vs[j]")} m->vs[j] = ${dupV("y->old")}; }
      else if (y->had) { if (m->st[j] == 0) m->used++; m->st[j] = 1; m->ks[j] = ${dupK("y->key")}; m->vs[j] = ${dupV("y->old")}; m->n++; }
      else if (f) { ${dropK("m->ks[j]")} ${dropV("m->vs[j]")} lab__gone_t${i}(m, j); }
    }
    ${dropK("t->key")} if (t->had) { ${dropV("t->old")} }
    lab_cell *next = t->next;
    t->cur = m; t->next = 0; t->had = 0;
    lab_drop(next);
    free(path);
    return;
  }` : ""}
  while (n-- > 0) {
    ${T} *y = path[n];
    ${S} *m = x->cur;
    lab__grow_t${i}(m);
    int f; uint32_t j = y->had ? lab__room_t${i}(m, y->key, &f) : lab__find_t${i}(m, y->key, &f);
    ${V} old = f ? m->vs[j] : ${zero(t.value)};
    if (y->had && f) m->vs[j] = y->old;
    else if (y->had) { if (m->st[j] == 0) m->used++; m->st[j] = 1; m->ks[j] = ${dupK("y->key")}; m->vs[j] = y->old; m->n++; }
    else if (f) { ${dropK("m->ks[j]")} lab__gone_t${i}(m, j); }
    x->cur = 0; x->key = y->key; x->had = f; x->old = old;
    x->next = lab_dup((lab_cell *)y);
    y->cur = m; y->next = 0;
    lab_drop((lab_cell *)x);
    x = y;
  }
  free(path);
}
${threads ? `// A table other threads may be reading, or changing too: its own store
// here, none of theirs touched, and no version of theirs made an old one
// (I1606). One no count is taken of is shared likewise (lab_freeze).
static lab_cell *lab__apart_t${i}(lab_cell *c) {
  ${S} *o = lab__copied_t${i}(((${T} *)c)->cur);
  lab_drop(c);
  return (lab_cell *)lab__made_t${i}(o);
}
` : ""}// A put (set) or remove: changed in place when nobody else holds t, else
// a new newest version, t becoming the change back to it (std.ts change).
static lab_cell *lab__change_t${i}(lab_cell *c, ${K} k, int set, ${V} v) {
  lab__reroot_t${i}((${T} *)c);${threads ? `
  if ((int32_t)c->rc <= 0 && c->rc != (LAB_SHARED | 1)) c = lab__apart_t${i}(c);` : ""}
  ${T} *t = (${T} *)c;
  ${S} *m = t->cur;
  if (set) lab__grow_t${i}(m);
  int f; uint32_t j = set ? lab__room_t${i}(m, k, &f) : lab__find_t${i}(m, k, &f);
  if (!set && !f) { ${dropK("k")} return c; }
  if (${threads ? "(t->h.rc & ~LAB_SHARED)" : "t->h.rc"} == 1) {
    if (set && f) { ${V} old = m->vs[j]; m->vs[j] = v; ${dropV("old")} (void)old; ${dropK("k")} }
    else if (set) { if (m->st[j] == 0) m->used++; m->st[j] = 1; m->ks[j] = k; m->vs[j] = v; m->n++; }
    else { ${dropK("m->ks[j]")} ${dropV("m->vs[j]")} lab__gone_t${i}(m, j); ${dropK("k")} }
    return c;
  }
  ${T} *nv = lab__made_t${i}(m);
  t->cur = 0; t->had = f; t->old = f ? m->vs[j] : ${zero(t.value)}; t->key = k;
  if (set && f) m->vs[j] = v;
  else if (set) { if (m->st[j] == 0) m->used++; m->st[j] = 1; m->ks[j] = ${dupK("k")}; m->vs[j] = v; m->n++; }
  else { ${dropK("m->ks[j]")} lab__gone_t${i}(m, j); }
  t->next = (lab_cell *)nv;
  lab_dup((lab_cell *)nv);
  lab_drop(c);
  return (lab_cell *)nv;
}`];
    if (has("empty")) out.push(`static lab_cell *lab_table_empty_t${i}(void) { return (lab_cell *)lab__made_t${i}(lab__store_t${i}(8)); }`);
    if (has("put")) out.push(`static lab_cell *lab_table_put_t${i}(lab_cell *c, ${K} k, ${V} v) { return lab__change_t${i}(c, k, 1, v); }`);
    if (has("remove")) out.push(`static lab_cell *lab_table_remove_t${i}(lab_cell *c, ${K} k) { return lab__change_t${i}(c, k, 0, ${zero(t.value)}); }`);
    if (has("has")) out.push(`static int32_t lab_table_has_t${i}(lab_cell *c, ${K} k) {
  lab__reroot_t${i}((${T} *)c);
  int f; lab__find_t${i}(((${T} *)c)->cur, k, &f);
  ${dropK("k")} lab_drop(c);
  return f;
}`);
    if (has("size")) out.push(`static lab_int lab_table_size_t${i}(lab_cell *c) { lab__reroot_t${i}((${T} *)c); lab_int n = LAB_SMALL(((${T} *)c)->cur->n); lab_drop(c); return n; }`);
    // No answer for a key it doesn't have.
    // The same, the table lent (round 13 P5).
    if (has("atb")) out.push(`static ${V} lab_table_atb_t${i}(lab_cell *c, ${K} k) {
  lab__reroot_t${i}((${T} *)c);
  ${S} *m = ((${T} *)c)->cur;
  int f; uint32_t j = lab__find_t${i}(m, k, &f);
  ${dropK("k")}
  if (!f) { lab_st = 1; return ${zero(t.value)}; }
  return ${dupV("m->vs[j]")};
}`);
    if (has("at")) out.push(`static ${V} lab_table_at_t${i}(lab_cell *c, ${K} k) {
  lab__reroot_t${i}((${T} *)c);
  ${S} *m = ((${T} *)c)->cur;
  int f; uint32_t j = lab__find_t${i}(m, k, &f);
  ${dropK("k")}
  if (!f) { lab_drop(c); lab_st = 1; return ${zero(t.value)}; }
  ${V} x = ${dupV("m->vs[j]")};
  lab_drop(c);
  return x;
}`);
    const lists = t.entries.map((d, j) => ({ d, j })).filter(({ j }) => arrayFns.has(`table.entries.t${i}.e${j}`));
    // compare's order: a tuple part by part.
    if (lists.length) out.push(`${kinds.has("int") ? `static inline int lab__ci_t${i}(lab_int a, lab_int b) {
  if (LAB_IS_SMALL(a) && LAB_IS_SMALL(b)) return LAB_VAL(a) < LAB_VAL(b) ? -1 : LAB_VAL(a) > LAB_VAL(b);
  lab__mag p, q;
  lab__mag_of(a, &p); lab__mag_of(b, &q);
  if (p.neg != q.neg) return p.neg ? -1 : 1;
  return p.neg ? lab__cmp(q.d, q.n, p.d, p.n) : lab__cmp(p.d, p.n, q.d, q.n);
}` : ""}
${kinds.has("f64") ? `static inline int lab__cf_t${i}(double a, double b) { return a < b ? -1 : a > b; }` : ""}
${kinds.has("i32") ? `static inline int lab__cb_t${i}(int32_t a, int32_t b) { return a < b ? -1 : a > b; }` : ""}
${kinds.has("text") ? `static inline int lab__ct_t${i}(lab_cell *a, lab_cell *b) {
  uint32_t n = LAB_TN(a) < LAB_TN(b) ? LAB_TN(a) : LAB_TN(b);
  int r = memcmp(LAB_TB(a), LAB_TB(b), n);
  return r ? (r < 0 ? -1 : 1) : LAB_TN(a) < LAB_TN(b) ? -1 : LAB_TN(a) > LAB_TN(b);
}` : ""}
${[...dataProtos(true), ...dataHelpers(true)].join("\n")}
static inline int lab__cmp_t${i}(const ${S} *t, uint32_t x, uint32_t y) {
  ${K} a = t->ks[x];
  ${K} b = t->ks[y];
  int r = 0;
${parts("").map(([x, at]) => `  if ((r = lab__c${x}_t${i}(a${at}, b${at}))) return r;`).join("\n")}
  return r;
}
// Its slots in that order: runs of 8 put in order by insertion, then
// merged in pairs. The table is given, where qsort's compare could only
// find it in a static, which threads listing at once would share (I1606).
static void lab__sort_t${i}(const ${S} *t, uint32_t *ix, uint32_t n) {
  for (size_t lo = 0; lo < n; lo += 8) for (size_t j = lo + 1; j < n && j < lo + 8; j++) {
    uint32_t x = ix[j];
    size_t k = j;
    for (; k > lo && lab__cmp_t${i}(t, x, ix[k - 1]) < 0; k--) ix[k] = ix[k - 1];
    ix[k] = x;
  }
  if (n <= 8) return;
  uint32_t *a = ix, *b = malloc(n * sizeof *b), *room = b;
  if (!b) lab_oom();
  for (size_t w = 8; w < n; w *= 2) {
    for (size_t lo = 0; lo < n; lo += 2 * w) {
      size_t mid = lo + w < n ? lo + w : n, hi = lo + 2 * w < n ? lo + 2 * w : n, x = lo, y = mid, k = lo;
      if (mid < hi && lab__cmp_t${i}(t, a[mid - 1], a[mid]) > 0) while (x < mid && y < hi) b[k++] = lab__cmp_t${i}(t, a[y], a[x]) < 0 ? a[y++] : a[x++];
      while (x < mid) b[k++] = a[x++];
      while (y < hi) b[k++] = a[y++];
    }
    uint32_t *was = a; a = b; b = was;
  }
  if (a != ix) memcpy(ix, a, n * sizeof *ix);
  free(room);
}`);
    // Int keys, all small and within 2^32 of each other (a counter's), are
    // sorted by a radix sort of (key − least, slot) words: no compare
    // called per pair (swarm's `keys of` each tick spent a third of its
    // run in qsort and the compare). 0 where it doesn't hold. A direct
    // table's slots hold a counter's keys in order already, but for one
    // turn round the end (C58n): at most one step down, and the last key
    // below the first, is a rotation, put right without a sort.
    if (lists.length && int) out.push(`static int lab__isort_t${i}(${S} *t, uint32_t *ix, uint32_t n) {
  if (n < 64) return 0;
  uint32_t down = 0, at = 0;
  for (uint32_t j = 1; j < n && down < 2; j++) if (lab__ci_t${i}(t->ks[ix[j - 1]], t->ks[ix[j]]) > 0) { down++; at = j; }
  if (down == 0) return 1;
  if (down == 1 && lab__ci_t${i}(t->ks[ix[n - 1]], t->ks[ix[0]]) < 0) {
    uint32_t *r = malloc(n * sizeof(uint32_t));
    if (!r) lab_oom();
    memcpy(r, ix + at, (n - at) * sizeof(uint32_t)); memcpy(r + (n - at), ix, at * sizeof(uint32_t));
    memcpy(ix, r, n * sizeof(uint32_t)); free(r);
    return 1;
  }
  int64_t lo = INT64_MAX, hi = INT64_MIN;
  for (uint32_t j = 0; j < n; j++) {
    lab_int k = t->ks[ix[j]];
    if (!LAB_IS_SMALL(k)) return 0;
    int64_t v = LAB_VAL(k);
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  uint64_t span = (uint64_t)hi - (uint64_t)lo;
  if (span >= 0xffffffffu) return 0;
  uint64_t *base = malloc(2 * (size_t)n * sizeof(uint64_t)), *a = base, *b = base + n;
  if (!base) lab_oom();
  for (uint32_t j = 0; j < n; j++) a[j] = (((uint64_t)LAB_VAL(t->ks[ix[j]]) - (uint64_t)lo) << 32) | ix[j];
  for (int shift = 32; shift < 64 && (span >> (shift - 32)); shift += 8) {
    uint32_t c[257] = {0};
    for (uint32_t j = 0; j < n; j++) c[((a[j] >> shift) & 255) + 1]++;
    for (int k = 1; k < 257; k++) c[k] += c[k - 1];
    for (uint32_t j = 0; j < n; j++) b[c[(a[j] >> shift) & 255]++] = a[j];
    uint64_t *x = a; a = b; b = x;
  }
  for (uint32_t j = 0; j < n; j++) ix[j] = (uint32_t)a[j];
  free(base);
  return 1;
}`);
    for (const { d, j } of lists) {
      const tag = d.cases.findIndex((c) => c.fields.length > 0), head = d.cases[tag].fields.findIndex((x) => x.t !== d);
      const cons = cname(d, tag), nil = cname(d, 1 - tag), item = d.cases[tag].fields[head].t;
      // A set's items are its keys, and a map's `keys of`; a map's
      // entries, pairs.
      const same = (x: LType) => x === kt || (typeof x === "object" && typeof kt === "object" && x.key === kt.key);
      const made = keyList(t, d) ? (same(item) ? dupK("t->ks[ix[j]]") : zero(item))
        : `(${ty(item)}){ ${same((item as RType).fields[0].t) ? dupK("t->ks[ix[j]]") : zero((item as RType).fields[0].t)}, ${dupV("t->vs[ix[j]]")} }`;
      // A key nothing ever fixed (an empty map nothing is put in) is held
      // as an Int, its entries' as another type: none are ever made.
      out.push(`// The entries as a list of ${keyList(t, d) ? "keys" : "pairs"}, in compare's order of their keys.
static lab_cell *lab_table_entries_t${i}_e${j}(lab_cell *c) {
  lab__reroot_t${i}((${T} *)c);
  ${S} *t = ((${T} *)c)->cur;
  uint32_t *ix = malloc((t->n ? t->n : 1) * sizeof(uint32_t)), n = 0;
  if (!ix) lab_oom();
  for (uint32_t j = 0; j < t->cap; j++) if (t->st[j] == 1) ix[n++] = j;
  ${int ? `if (!lab__isort_t${i}(t, ix, n)) ` : ""}lab__sort_t${i}(t, ix, n);
  lab_cell *acc = &${nil};
  for (uint32_t j = n; j-- > 0;) {
    ${cons} *e = lab_new(sizeof(${cons}), ${tnum.get(d.key)}, ${tag});
    e->f${head} = ${made};
    e->f${1 - head} = acc; acc = (lab_cell *)e;
  }
  free(ix);
  lab_drop(c);
  return acc;
}`);
    }
    // `array of` its keys (C58j): sorted as the entries are, straight into
    // the array's buffer.
    for (const [, j, ai] of keyArrays.filter(([x]) => x === i)) {
      const a = lowered.arrays[ai], { buf: B, view: AV } = aname.get(a.key)!;
      const wr = (x: string) => (a.item === "int" ? `lab__wr_a${ai}(b, k, ${x});` : `b->it[k] = ${x};`);
      out.push(`static ${AV} lab__keys_t${i}_e${j}_a${ai}(lab_cell *c) {
  lab__reroot_t${i}((${T} *)c);
  ${S} *t = ((${T} *)c)->cur;
  uint32_t *ix = malloc((t->n ? t->n : 1) * sizeof(uint32_t)), n = 0;
  if (!ix) lab_oom();
  for (uint32_t j = 0; j < t->cap; j++) if (t->st[j] == 1) ix[n++] = j;
  ${int ? `if (!lab__isort_t${i}(t, ix, n)) ` : ""}lab__sort_t${i}(t, ix, n);
  ${B} *b = lab__buf_a${ai}(n, 0);
  for (uint32_t j = 0, k = b->lo; j < n; j++, k++) { ${wr(dupK("t->ks[ix[j]]"))} }
  ${AV} r = lab__view_a${ai}((lab_cell *)b, b->lo, n);
  free(ix);
  lab_drop(c);
  return r;
}`);
    }
    return out;
  }
  // A map on threads (L101, scalar.ts `par:map`): its items and its
  // function, which only computes, given; the array of what it gives, or
  // nothing with lab_st set. The items are run from the first, as the
  // library's map runs them (C408), held last first so the slots are
  // taken from the top, on this thread till they have taken a
  // millisecond; the rest are then shared out (lab_pool_run), the function
  // and the items marked shared first. One that failed on another thread
  // (an abort, a stop, Int32 arithmetic that overflowed) is run again here
  // in its turn, as are the rest when nothing may be shared, so the map
  // fails as it would have in order: at the first item that fails.
  // A together on threads (C201, scalar.ts `par:together`): its list of
  // actions, each of nothing, which only compute; the list of what they
  // give, or nothing with lab_st set. As parC's items, but in the list's
  // order, as the evaluator runs them, and the together fails at the first
  // action that does. Its actions are few and each may be long, so they
  // are all shared out at once, unless the together took under a
  // millisecond the last time (lab_together_quick): then they run here
  // from the first till they have taken one.
  function togetherC(p: { n: number; ti: DType; to: DType }, stops: boolean, fuelled: boolean): string {
    const { n, ti, to } = p, J = `lab_together_job_${n}`;
    const shape = (d: DType) => { const tag = d.cases.findIndex((c) => c.fields.length > 0), head = d.cases[tag].fields.findIndex((x) => x.t !== d); return { cons: cname(d, tag), nil: cname(d, 1 - tag), type: tnum.get(d.key)!, tag, head, rest: 1 - head, t: d.cases[tag].fields[head].t }; };
    const i = shape(ti), o = shape(to), tf = i.t as FType, To = ty(o.t);
    const failed = `lab_st${fuelled ? " || lab_fuel != INFINITY" : ""}`;
    return `typedef struct { lab_cell **in; ${To} *out; char *bad; int64_t next, n; } ${J};
static void lab_together_one_${n}(${J} *j, int64_t k) {
  lab_cell *f = lab_dup(j->in[k]);
  j->out[k] = ((${fname.get(tf.key)})((lab_closure *)f)->code)(f);
}
static void lab_together_work_${n}(void *p) {
  ${J} *j = p;
  volatile int64_t k;${stops ? `
  jmp_buf here, *was = lab_stop_at;
  if (setjmp(here)) lab_st = 0;
  lab_stop_at = &here;` : ""}
  while ((k = __atomic_fetch_add(&j->next, 1, __ATOMIC_RELAXED)) < j->n) {
    lab_together_one_${n}(j, k);
    if (${failed}) { if (lab_st >= 2) { lab_drop(lab_reason); lab_reason = 0; } lab_st = 0;${fuelled ? " lab_fuel = INFINITY;" : ""} }
    else { j->bad[k] = 0; if (lab_on_pool) __atomic_fetch_add(&lab_par_items, 1, __ATOMIC_RELAXED); }
  }${stops ? `
  lab_stop_at = was;` : ""}
}
static int lab_together_quick_${n} = 0;
static lab_cell *lab_par_together_${n}(lab_cell *l) {
  int64_t n = 0, left = 0, k = 0;
  int always = lab_par_always;
  lab_par_always = 0;
  int quick = !always && __atomic_load_n(&lab_together_quick_${n}, __ATOMIC_RELAXED);
  lab_cell *p;
  for (p = l; p->tag == ${i.tag}; p = ((${i.cons} *)p)->f${i.rest}) n++;
  ${J} j = { malloc((size_t)(n ? n : 1) * sizeof(lab_cell *)), malloc((size_t)(n ? n : 1) * sizeof(${To})), malloc((size_t)(n ? n : 1)), 0, n };
  struct timespec t0;
  if (!j.in || !j.out || !j.bad) lab_oom();
  for (p = l; p->tag == ${i.tag}; p = ((${i.cons} *)p)->f${i.rest}) j.in[k++] = lab_dup(((${i.cons} *)p)->f${i.head});
  lab_drop(l);
  memset(j.bad, 1, (size_t)n);
  clock_gettime(CLOCK_MONOTONIC, &t0);
  while (quick && left < n) {
    lab_together_one_${n}(&j, left);
    if (lab_st) { k = left; goto failed; }
    j.bad[left++] = 0;
    if (left < n && lab_par_worth(&t0)) break;
  }
  if (left < n${fuelled ? " && lab_fuel == INFINITY" : ""} && lab_pool_ready()) {
    lab_share_no = 0;
    size_t mk = lab_mk_n;
    for (k = left; k < n; k++) lab_share(j.in[k]);
    lab_shared();
    // Its items are given away as it goes: their marks are forgotten, not
    // undone, unless they can't be given away.
    if (lab_share_no) lab_unshare(mk); else lab_mk_n = mk;
    if (!lab_share_no) { j.next = left; lab_pool_run(lab_together_work_${n}, &j); }
  }
  for (k = left; k < n; k++) {
    if (!j.bad[k]) continue;
    lab_together_one_${n}(&j, k);
    if (lab_st) goto failed;
    j.bad[k] = 0;
  }
  if (!always) __atomic_store_n(&lab_together_quick_${n}, !lab_par_worth(&t0), __ATOMIC_RELAXED);
  lab_cell *r = (lab_cell *)&${o.nil};
  for (k = n; k-- > 0;) { ${o.cons} *c = lab_new(sizeof(${o.cons}), ${o.type}, ${o.tag}); c->f${o.head} = j.out[k]; c->f${o.rest} = r; r = (lab_cell *)c; }
  for (k = 0; k < n; k++) lab_drop(j.in[k]);
  free(j.in); free(j.out); free(j.bad);
  return r;
failed:
  ${counted(o.t) ? `for (int64_t m = 0; m < n; m++) if (m != k && !j.bad[m]) ${drop(o.t, "j.out[m]")}\n  ` : ""}for (int64_t m = 0; m < n; m++) lab_drop(j.in[m]);
  free(j.in); free(j.out); free(j.bad);
  return 0;
}`;
  }

  // A function's two calls of itself on the threads (C61e3, dcC): each a
  // task holding its inputs and, once made, its answer. lab_both_N makes
  // the first here and the second wherever a thread takes it; its answer
  // is the first's, the second's in lab_both_r_N. At the top, a run that
  // took under a millisecond the last time, or inputs that can't be
  // shared, make the two here in turn (lab_both_alone_N), as a failed run
  // does again with copies of the inputs kept for it.
  function bothC(gi: number, stops: boolean, fuelled: boolean): string {
    const g = funcs[gi], R = ty(g.result), J = `lab_both_job_${gi}`, nm = names.get(gi)!;
    const ins = (x: string) => g.params.map((_, i) => `${x}${i}`);
    const params = [...g.params.map((t, i) => `${ty(t)} a${i}`), ...g.params.map((t, i) => `${ty(t)} b${i}`)].join(", ");
    const failed = `lab_st${fuelled ? " || lab_fuel != INFINITY" : ""}`;
    const clear = `if (lab_st >= 2) { lab_drop(lab_reason); lab_reason = 0; } lab_st = 0;${fuelled ? " lab_fuel = INFINITY;" : ""}`;
    const dropR = (x: string) => (counted(g.result) ? drop(g.result, x) : "");
    const dropAll = (x: string) => g.params.map((t, i) => (counted(t) ? drop(t, `${x}${i}`) : "")).join(" ");
    return `typedef struct { lab_dc_task t; ${g.params.map((t, i) => `${ty(t)} a${i};`).join(" ")} ${R} r; int bad; } ${J};
static _Thread_local ${R} lab_both_r_${gi};
static int lab_both_quick_${gi} = 0, lab_both_rest_${gi} = 0, lab_both_dear_${gi} = 0;
static _Thread_local unsigned lab_both_tick_${gi} = 0;
static void lab_both_one_${gi}(lab_dc_task *t) {
  ${J} *j = (${J} *)t;${stops ? `
  jmp_buf here, *was = lab_stop_at;
  if (setjmp(here)) { lab_st = 0; lab_stop_at = was; j->bad = 1; __atomic_store_n(&lab_dc_failed, 1, __ATOMIC_RELAXED); return; }
  lab_stop_at = &here;` : ""}
  ${R} r = ${nm}(${ins("j->a").join(", ")});${stops ? `
  lab_stop_at = was;` : ""}
  if (${failed}) { ${clear} j->bad = 1; __atomic_store_n(&lab_dc_failed, 1, __ATOMIC_RELAXED); }
  else { j->r = r; j->bad = 0; }
}
static ${R} lab_both_alone_${gi}(${params}) {
  int d = lab_dc_depth;
  lab_dc_depth = LAB_DC_MAX;
  ${R} r0 = ${nm}(${ins("a").join(", ")});
  if (lab_st) { lab_dc_depth = d; ${dropAll("b")} return ${zero(g.result)}; }
  ${R} r1 = ${nm}(${ins("b").join(", ")});
  lab_dc_depth = d;
  if (lab_st) { ${dropR("r0")} return ${zero(g.result)}; }
  lab_both_r_${gi} = r1;
  return r0;
}
typedef struct { ${J} *a, *b; } ${J}_top;
static void lab_both_top_${gi}(void *p) {
  ${J}_top *c = p;
  if (lab_on_pool) { lab_dc_serve(); return; }
  lab_dc_depth = 1;
  lab_both_one_${gi}(&c->a->t);
  lab_dc_join(&c->b->t);
  lab_dc_depth = 0;
  lab_dc_finish();
}
static ${R} lab_both_${gi}(${params}) {
  int top = !lab_dc_depth, always = lab_par_always;
  lab_par_always = 0;
  struct timespec t0;
  ${J} ja = { { lab_both_one_${gi}, 0, 0, lab_dc_depth + 1 }, ${[...ins("a"), zero(g.result), "1"].join(", ")} }, jb = { { lab_both_one_${gi}, 0, 0, lab_dc_depth + 1 }, ${[...ins("b"), zero(g.result), "1"].join(", ")} };
  if (top) {
    // A site whose last runs on the threads cost more to share than they
    // ran stays alone a while (C328): 64 calls, twice as many each time
    // in a row.
    if (!always) {
      int rest = __atomic_load_n(&lab_both_rest_${gi}, __ATOMIC_RELAXED);
      if (rest > 0) { __atomic_store_n(&lab_both_rest_${gi}, rest - 1, __ATOMIC_RELAXED); return lab_both_alone_${gi}(${[...ins("a"), ...ins("b")].join(", ")}); }
    }
    // A quick site's calls are timed one in 16: reading the clock twice
    // was most of bazaar's 826 k quick calls.
    if (!always && __atomic_load_n(&lab_both_quick_${gi}, __ATOMIC_RELAXED) && (++lab_both_tick_${gi} & 15)) return lab_both_alone_${gi}(${[...ins("a"), ...ins("b")].join(", ")});
    clock_gettime(CLOCK_MONOTONIC, &t0);
    if (!always && __atomic_load_n(&lab_both_quick_${gi}, __ATOMIC_RELAXED)) {
      ${R} r = lab_both_alone_${gi}(${[...ins("a"), ...ins("b")].join(", ")});
      __atomic_store_n(&lab_both_quick_${gi}, !lab_par_worth(&t0), __ATOMIC_RELAXED);
      return r;
    }
  }
  lab_share_no = 0;
  size_t mk = lab_mk_n;
  ${g.params.map((t, i) => (counted(t) ? share(t, `b${i}`) : "")).join(" ")}
  lab_shared();
  // Its inputs are given away: below the top, their marks are forgotten,
  // not undone (what they reach may be freed by another thread). At the
  // top they are held (ka, kb) until every thread is done, and then
  // counted by this thread alone again (C328): else every later count of
  // what they reach is an atomic one, bazaar's rows for the rest of the
  // run.
  // Where they can't be given away, nothing was: undone at once.
  if (lab_share_no) lab_unshare(mk); else if (!top) lab_mk_n = mk;
  struct timespec t1;
  if (top) clock_gettime(CLOCK_MONOTONIC, &t1);
  if (lab_share_no) return lab_both_alone_${gi}(${[...ins("a"), ...ins("b")].join(", ")});
  if (top) {
    ${g.params.map((t, i) => `${ty(t)} ka${i} = ${dup(t, `a${i}`)}; ${ty(t)} kb${i} = ${dup(t, `b${i}`)};`).join(" ")}
    ${J}_top c = { &ja, &jb };
    lab_dc_done = 0; lab_dc_failed = 0;
    lab_dc_push(&jb.t);
    lab_pool_run(lab_both_top_${gi}, &c);
    lab_unshare(mk);
    if (!always) {
      struct timespec t2;
      clock_gettime(CLOCK_MONOTONIC, &t2);
      double share = (double)(t1.tv_sec - t0.tv_sec) * 1e3 + (double)(t1.tv_nsec - t0.tv_nsec) / 1e6, run = (double)(t2.tv_sec - t1.tv_sec) * 1e3 + (double)(t2.tv_nsec - t1.tv_nsec) / 1e6;
      if (share >= run) { int d = __atomic_load_n(&lab_both_dear_${gi}, __ATOMIC_RELAXED); __atomic_store_n(&lab_both_rest_${gi}, 64 << d, __ATOMIC_RELAXED); if (d < 16) __atomic_store_n(&lab_both_dear_${gi}, d + 1, __ATOMIC_RELAXED); }
      else __atomic_store_n(&lab_both_dear_${gi}, 0, __ATOMIC_RELAXED);
    }
    if (lab_dc_failed) {
      if (!ja.bad) { ${dropR("ja.r")} }
      if (!jb.bad) { ${dropR("jb.r")} }
      lab_dc_failed = 0;
      return lab_both_alone_${gi}(${[...ins("ka"), ...ins("kb")].join(", ")});
    }
    ${dropAll("ka")} ${dropAll("kb")}
    if (!always) __atomic_store_n(&lab_both_quick_${gi}, !lab_par_worth(&t0), __ATOMIC_RELAXED);
  } else {
    int d = lab_dc_depth;
    lab_dc_push(&jb.t);
    lab_dc_depth = d + 1;
    lab_both_one_${gi}(&ja.t);
    lab_dc_depth = d;
    lab_dc_join(&jb.t);
    if (ja.bad || jb.bad) {
      if (!ja.bad) { ${dropR("ja.r")} }
      if (!jb.bad) { ${dropR("jb.r")} }
      lab_st = 1;
      return ${zero(g.result)};
    }
  }
  lab_both_r_${gi} = jb.r;
  return ja.r;
}`;
  }

  // A keep on threads (C202, scalar.ts `par:keep`) likewise, its tests'
  // answers kept, then the items that passed, in order, in an array. The
  // library's keep tests its items from the first, so they are held last
  // first: run from the back of that, the keep fails at the first item
  // that fails, as in order.
  // all pass and any pass (C202b) likewise from the first item, the
  // answer the first test that decides (fails for all, passes for any),
  // or one that fails before it the failure.
  // The split a thread's search takes the items of at its first choice
  // (from lab__split, or -1 for all, to before lab__split_hi), and how many
  // that choice had, then each list type's split: the list of those items,
  // or none past the last.
  function splitC(TL: string): string {
    // A count, an all or (C43i) a first splits by its first two choices (C43 deeper
    // splits): lab__split2 the items kept at the second, taken up once the
    // first is split, and lab__seen2 how many that one had.
    return [`static ${TL}int64_t lab__split = -1, lab__seen = -1, lab__split2 = -1, lab__seen2 = -1, lab__split_hi = 0, lab__split2_hi = 0;
${planC}
static double lab_split_hold(void) { double j = (double)lab__split; lab__split = -1; return j; }
static double lab_split_give(double j) { lab__split = (int64_t)j; return 0; }`, ...[...splitLists.values()].map(({ n, t }) => {
      const c = t.cases.findIndex((x) => x.fields.length > 0), nil = `(&${cname(t, 1 - c)})`, C = cname(t, c);
      const ri = t.cases[c].fields.findIndex((x) => x.t === t), hi = 1 - ri, h = t.cases[c].fields[hi].t;
      return `static lab_cell *lab_split_${n}(lab_cell *l) {
  if (lab__split < 0) return l;
  int64_t j = lab__split, to = lab__split_hi, m = 0;
  lab_cell *got = ${nil}, *last = 0, *p;
  lab__split = lab__split2; lab__split_hi = lab__split2_hi; lab__split2 = -1;
  for (p = l; p->tag == ${c}; p = ((${C} *)p)->f${ri}, m++) {
    if (m < j || m >= to) continue;
    lab_cell *x = lab_new(sizeof(${C}), ${tnum.get(t.key)}, ${c});
    ((${C} *)x)->f${hi} = ${dup(h, `((${C} *)p)->f${hi}`)}; ((${C} *)x)->f${ri} = ${nil};
    if (last) ((${C} *)last)->f${ri} = x; else got = x;
    last = x;
  }
  if (lab__seen < 0) lab__seen = m; else lab__seen2 = m;
  lab_drop(l);
  return got;
}`;
    })].join("\n");
  }
  // A count of a search split by its first choice (C203), as compiled
  // JavaScript's (branches-rt.ts searchPure), and since C43g by its first
  // two: the runs below, each count added (an all's lists joined).
  function countC(p: { n: number; tf: FType; how: SearchHow }, stops: boolean, fuelled: boolean): string {
    if (p.how === "first") return firstSearchC(p, stops, fuelled);
    const { n, tf, how } = p, J = `lab_par_cjob_${n}`, call = (f: string) => `((${fname.get(tf.key)})((lab_closure *)${f})->code)(${f})`;
    const t = tf.result, T = ty(t), drop1 = (x: string) => drop(t, x);
    // An all's lists joined in order: each list's cells copied onto the
    // ones after it, from the last.
    let join = "", joined = "";
    if (how === "all") {
      const d = t as DType, c = d.cases.findIndex((x) => x.fields.length > 0), C = cname(d, c);
      const ri = d.cases[c].fields.findIndex((x) => x.t === d), hi = 1 - ri, h = d.cases[c].fields[hi].t;
      join = `static lab_cell *lab_par_join_${n}(lab_cell *a, lab_cell *b) {
  lab_cell *r = b, *last = 0, *p;
  for (p = a; p->tag == ${c}; p = ((${C} *)p)->f${ri}) {
    lab_cell *x = lab_new(sizeof(${C}), ${tnum.get(d.key)}, ${c});
    ((${C} *)x)->f${hi} = ${dup(h, `((${C} *)p)->f${hi}`)}; ((${C} *)x)->f${ri} = b;
    if (last) ((${C} *)last)->f${ri} = x; else r = x;
    last = x;
  }
  lab_drop(a);
  return r;
}
`;
      joined = `  for (k = m - 1; k-- > 0;) seq[m - 1] = lab_par_join_${n}(seq[k], seq[m - 1]);
  r = seq[m - 1];`;
    } else joined = "  for (r = seq[0], k = 1; k < m; k++) r = lab_int_add(r, seq[k]);";
    // The runs: the first choice's item ji, and the second's jj (-1: all
    // of them), each its answer and how many its second choice had.
    return `${join}typedef struct { lab_cell *f; ${T} *out; char *bad; int64_t *ji, *jj, *ih, *jh, *seen; int64_t next, lo; } ${J};
static void lab_par_cone_${n}(${J} *j, int64_t k) {
  lab_cell *f = lab_dup(j->f);
  lab__split = j->ji[k]; lab__split_hi = j->ih[k]; lab__split2 = j->jj[k]; lab__split2_hi = j->jh[k]; lab__seen = -1; lab__seen2 = -1;
  j->out[k] = ${call("f")};
  j->seen[k] = lab__seen2;
  lab__split = -1; lab__split2 = -1;
}
static void lab_par_cwork_${n}(void *p) {
  ${J} *j = p;
  volatile int64_t k;${stops ? `
  jmp_buf here, *was = lab_stop_at;
  if (setjmp(here)) lab_st = 0;
  lab_stop_at = &here;` : ""}
  while ((k = __atomic_sub_fetch(&j->next, 1, __ATOMIC_RELAXED)) >= j->lo) {
    lab_par_cone_${n}(j, k);
    if (lab_st${fuelled ? " || lab_fuel != INFINITY" : ""}) { if (lab_st >= 2) { lab_drop(lab_reason); lab_reason = 0; } lab_st = 0;${fuelled ? " lab_fuel = INFINITY;" : ""} }
    else { j->bad[k] = 0; if (lab_on_pool) __atomic_fetch_add(&lab_par_items, 1, __ATOMIC_RELAXED); }
  }
  lab__split = -1; lab__split2 = -1;${stops ? `
  lab_stop_at = was;` : ""}
}
static ${J} lab_par_cjobs_${n}(lab_cell *f, int64_t m) {
  ${J} j = { f, malloc((size_t)(m ? m : 1) * sizeof(${T})), malloc((size_t)(m ? m : 1)), malloc((size_t)(m ? m : 1) * 8), malloc((size_t)(m ? m : 1) * 8), malloc((size_t)(m ? m : 1) * 8), malloc((size_t)(m ? m : 1) * 8), malloc((size_t)(m ? m : 1) * 8), 0, 0 };
  if (!j.out || !j.bad || !j.ji || !j.jj || !j.ih || !j.jh || !j.seen) lab_oom();
  memset(j.bad, 1, (size_t)m);
  return j;
}
static void lab_par_cfree_${n}(${J} *j, int all) {
  if (all) for (int64_t k = 0; k < j->next; k++) if (!j->bad[k]) ${drop1("j->out[k]")}
  free(j->out); free(j->bad); free(j->ji); free(j->jj); free(j->ih); free(j->jh); free(j->seen);
}
// Runs m jobs: here in turn till the search has taken a millisecond, then
// the rest on the threads (par 1; -1 when what it holds can't be shared),
// then here in turn those that failed there. 1 when one failed here.
static int lab_par_crun_${n}(${J} *j, int64_t m, int *par, const struct timespec *t0) {
  for (j->lo = 0; j->lo < m && *par != 1; j->lo++) {
    if (!*par && lab_par_worth(t0)${fuelled ? " && lab_fuel == INFINITY" : ""} && lab_pool_ready()) {
      lab_share_no = 0;
      lab_share(j->f);
      lab_shared();
      *par = lab_share_no ? -1 : 1;
      if (*par == 1) break;
    }
    lab_par_cone_${n}(j, j->lo);
    if (lab_st) { j->next = m; if (lab_st >= 2) { lab_drop(lab_reason); lab_reason = 0; } lab_st = 0; return 1; }
    j->bad[j->lo] = 0;
  }
  if (j->lo < m) { j->next = m;${how === "count" ? " lab_freeze();" : ""} lab_pool_run(lab_par_cwork_${n}, j);${how === "count" ? " lab_thaw();" : ""} }
  j->next = m;
  for (int64_t k = 0; k < m; k++) {
    if (!j->bad[k]) continue;
    lab_par_cone_${n}(j, k);
    if (lab_st) { if (lab_st >= 2) { lab_drop(lab_reason); lab_reason = 0; } lab_st = 0; return 1; }
    j->bad[k] = 0;
  }
  return 0;
}
// The run keeping the first item of the first two choices here, which says
// how many the first had and the second there; then the first choice's
// other items, each keeping its second choice's first, which say how many
// their second had; then every item of each second choice after its first.
// The answers are put together in order. Where one failed, the whole search
// runs again here in turn, so an abort is the first in order's.
// What the search shares is held till it is counted by one thread again.
static ${T} lab_par_search_in_${n}(lab_cell *f);
static ${T} lab_par_search_${n}(lab_cell *f) {
  size_t mk = lab_mk_n;
  // A search inside a piece of another (a first in an all's body) leaves
  // that one's split and counts as they were, its own pieces' too (I829).
  int64_t was = lab__split, was2 = lab__split2, wasH = lab__split_hi, was2H = lab__split2_hi, outer = lab__seen, outer2 = lab__seen2;
  lab_cell *h = lab_dup(f);
  ${T} r = lab_par_search_in_${n}(f);
  lab__split = was; lab__split2 = was2; lab__split_hi = wasH; lab__split2_hi = was2H; lab__seen = outer; lab__seen2 = outer2;
  lab_unshare(mk);
  lab_drop(h);
  return r;
}
static ${T} lab_par_search_in_${n}(lab_cell *f) {
  int64_t was = lab__split, was2 = lab__split2, wasH = lab__split_hi, was2H = lab__split2_hi, outer = lab__seen, outer2 = lab__seen2, n1, m0, k, i, m, b;
  int par = 0, always = lab_par_always;
  lab_par_always = 0;
  struct timespec t0;
  lab_cell *g = lab_dup(f);
  ${T} r;
  ${T} *seq;
  clock_gettime(CLOCK_MONOTONIC, &t0);
  if (always) t0.tv_sec -= 3600;
  lab__split = 0; lab__split_hi = 1; lab__split2 = 0; lab__split2_hi = 1; lab__seen = -1; lab__seen2 = -1;
  r = ${call("g")};
  n1 = lab__seen; m0 = lab__seen2;
  lab__split = was; lab__split2 = was2; lab__split_hi = wasH; lab__split2_hi = was2H; lab__seen = outer; lab__seen2 = outer2;
  if (lab_st) { lab_drop(f); return ${zero(t)}; }
  if (n1 < 1) n1 = 1;
  if (m0 < 1) m0 = 1;
  if (n1 == 1 && m0 == 1) { lab_drop(f); return r; }
  ${J} a, c;
  // Many of them: some at a time (lab__plan), in one round.
  if (n1 * m0 > LAB_PAIRS) {
    m = lab__plan(n1, m0, 0, 0, 0, 0);
    a = lab_par_cjobs_${n}(f, m);
    lab__plan(n1, m0, a.ji, a.ih, a.jj, a.jh);
    if (lab_par_crun_${n}(&a, m, &par, &t0)) { lab_par_cfree_${n}(&a, 1); goto again; }
    seq = malloc((size_t)(m + 1) * sizeof(${T}));
    if (!seq) lab_oom();
    for (seq[0] = r, k = 0; k < m; k++) seq[k + 1] = a.out[k];
    m++;
${joined}
    free(seq);
    lab_par_cfree_${n}(&a, 0);
    lab_drop(f);
    return r;
  }
  a = lab_par_cjobs_${n}(f, n1 - 1);
  for (k = 0; k < n1 - 1; k++) { a.ji[k] = k + 1; a.jj[k] = 0; a.ih[k] = k + 2; a.jh[k] = 1; }
  if (lab_par_crun_${n}(&a, n1 - 1, &par, &t0)) { lab_par_cfree_${n}(&a, 1); goto again; }
  // Each second choice's other items, by first item, in order.
  for (m = m0 - 1, k = 0; k < n1 - 1; k++) m += a.seen[k] > 1 ? a.seen[k] - 1 : 0;
  c = lab_par_cjobs_${n}(f, m);
  for (i = 0, b = 0; i < n1; i++) for (k = 1; k < (i ? a.seen[i - 1] : m0); k++) { c.ji[b] = i; c.jj[b] = k; c.ih[b] = i + 1; c.jh[b] = k + 1; b++; }
  if (lab_par_crun_${n}(&c, m, &par, &t0)) { lab_par_cfree_${n}(&a, 1); lab_par_cfree_${n}(&c, 1); goto again; }
  seq = malloc((size_t)(n1 + m) * sizeof(${T}));
  if (!seq) lab_oom();
  for (i = 0, b = 0, m = 0; i < n1; i++) {
    seq[m++] = i ? a.out[i - 1] : r;
    for (k = 1; k < (i ? a.seen[i - 1] : m0); k++) seq[m++] = c.out[b++];
  }
${joined}
  free(seq);
  lab_par_cfree_${n}(&a, 0); lab_par_cfree_${n}(&c, 0);
  lab_drop(f);
  return r;
again:
  ${drop1("r")}
  lab__split = -1; lab__split2 = -1;
  r = ${call("f")};
  lab__split = was; lab__split2 = was2; lab__split_hi = wasH; lab__split2_hi = was2H; lab__seen = outer; lab__seen2 = outer2;
  return r;
}`;
  }
  // A first of a search split by its first choice (C203c), as compiled
  // JavaScript's (branches-rt.ts searchPure with first), and since C43i by
  // its first two, as a count is (C43g): the run keeping the first item of
  // both here, which says how many each had; then, in order, the second
  // choice's other items under the first's first and the first choice's
  // other items each keeping its second's first (which say how many their
  // second had); then, under each of those before the first with an answer,
  // its second choice's other items. Each such set of runs goes from the
  // front on the threads, a thread taking none past the first with an
  // answer (stop). Here, in order, the first run with an answer is the
  // answer, one that aborted or wasn't run running again here first; none
  // with an answer fails (1), for the default. bad: 1 not run or aborted,
  // 2 no answer, 0 answered.
  function firstSearchC(p: { n: number; tf: FType }, stops: boolean, fuelled: boolean): string {
    const { n, tf } = p, J = `lab_par_fjob_${n}`, call = (f: string) => `((${fname.get(tf.key)})((lab_closure *)${f})->code)(${f})`;
    const t = tf.result, T = ty(t);
    return `typedef struct { lab_cell *f; ${T} *out; char *bad; int64_t *ji, *jj, *ih, *jh, *seen; int64_t next, stop, n; } ${J};
static void lab_par_fone_${n}(${J} *j, int64_t k) {
  lab_cell *f = lab_dup(j->f);
  lab__split = j->ji[k]; lab__split_hi = j->ih[k]; lab__split2 = j->jj[k]; lab__split2_hi = j->jh[k]; lab__seen = -1; lab__seen2 = -1;
  j->out[k] = ${call("f")};
  j->seen[k] = lab__seen2;
  lab__split = -1; lab__split2 = -1;
}
static void lab_par_fwork_${n}(void *p) {
  ${J} *j = p;
  volatile int64_t k;${stops ? `
  jmp_buf here, *was = lab_stop_at;
  if (setjmp(here)) lab_st = 0;
  lab_stop_at = &here;` : ""}
  while ((k = __atomic_fetch_add(&j->next, 1, __ATOMIC_RELAXED)) < j->n) {
    if (k > __atomic_load_n(&j->stop, __ATOMIC_RELAXED)) break;
    lab_par_fone_${n}(j, k);
    if (lab_st >= 2${fuelled ? " || lab_fuel != INFINITY" : ""}) { if (lab_st >= 2) { lab_drop(lab_reason); lab_reason = 0; } lab_st = 0;${fuelled ? " lab_fuel = INFINITY;" : ""} }
    else if (lab_st) { lab_st = 0; j->bad[k] = 2; if (lab_on_pool) __atomic_fetch_add(&lab_par_items, 1, __ATOMIC_RELAXED); }
    else {
      int64_t s = __atomic_load_n(&j->stop, __ATOMIC_RELAXED);
      j->bad[k] = 0; if (lab_on_pool) __atomic_fetch_add(&lab_par_items, 1, __ATOMIC_RELAXED);
      while (s > k && !__atomic_compare_exchange_n(&j->stop, &s, k, 0, __ATOMIC_RELAXED, __ATOMIC_RELAXED));
    }
  }
  lab__split = -1; lab__split2 = -1;${stops ? `
  lab_stop_at = was;` : ""}
}
static ${J} lab_par_fjobs_${n}(lab_cell *f, int64_t m) {
  int64_t z = m ? m : 1;
  ${J} j = { f, malloc((size_t)z * sizeof(${T})), malloc((size_t)z), malloc((size_t)z * 8), malloc((size_t)z * 8), malloc((size_t)z * 8), malloc((size_t)z * 8), malloc((size_t)z * 8), 0, m, m };
  if (!j.out || !j.bad || !j.ji || !j.jj || !j.ih || !j.jh || !j.seen) lab_oom();
  memset(j.bad, 1, (size_t)z);
  return j;
}
// Its answers but the one at keep (-1: none) given back, and the job freed.
static void lab_par_ffree_${n}(${J} *j, int64_t keep) {
  ${counted(t) ? `for (int64_t m = 0; m < j->n; m++) if (m != keep && !j->bad[m]) ${drop(t, "j->out[m]")}
  ` : ""}free(j->out); free(j->bad); free(j->ji); free(j->jj); free(j->ih); free(j->jh); free(j->seen);
}
// The jobs run here in order till the search has taken a millisecond,
// then the rest on the threads (par 1; -1 when what it holds can't be
// shared), then in order here: the first with an answer (-1: none; -2: one
// aborted, lab_st saying how).
static int64_t lab_par_frun_${n}(${J} *j, int *par, const struct timespec *t0) {
  int64_t lo;
  for (lo = 0; lo < j->n; lo++) {
    if (!*par && lab_par_worth(t0)${fuelled ? " && lab_fuel == INFINITY" : ""} && lab_pool_ready()) {
      lab_share_no = 0;
      lab_share(j->f);
      lab_shared();
      *par = lab_share_no ? -1 : 1;
    }
    if (*par == 1) break;
    lab_par_fone_${n}(j, lo);
    if (lab_st == 1) { lab_st = 0; j->bad[lo] = 2; continue; }
    if (lab_st) return -2;
    j->bad[lo] = 0;
    return lo;
  }
  if (lo < j->n) { j->next = lo; lab_pool_run(lab_par_fwork_${n}, j); }
  for (int64_t k = lo; k < j->n; k++) {
    if (j->bad[k] == 2) continue;
    if (j->bad[k] == 1) {
      lab_par_fone_${n}(j, k);
      if (lab_st == 1) { lab_st = 0; j->bad[k] = 2; continue; }
      if (lab_st) return -2;
      j->bad[k] = 0;
    }
    return k;
  }
  return -1;
}
// What the search shares is held till it is counted by one thread again.
static ${T} lab_par_search_in_${n}(lab_cell *f);
static ${T} lab_par_search_${n}(lab_cell *f) {
  size_t mk = lab_mk_n;
  // A search inside a piece of another (a first in an all's body) leaves
  // that one's split and counts as they were, its own pieces' too (I829).
  int64_t was = lab__split, was2 = lab__split2, wasH = lab__split_hi, was2H = lab__split2_hi, outer = lab__seen, outer2 = lab__seen2;
  lab_cell *h = lab_dup(f);
  ${T} r = lab_par_search_in_${n}(f);
  lab__split = was; lab__split2 = was2; lab__split_hi = wasH; lab__split2_hi = was2H; lab__seen = outer; lab__seen2 = outer2;
  lab_unshare(mk);
  lab_drop(h);
  return r;
}
static ${T} lab_par_search_in_${n}(lab_cell *f) {
  int64_t was = lab__split, was2 = lab__split2, wasH = lab__split_hi, was2H = lab__split2_hi, outer = lab__seen, outer2 = lab__seen2, n1, m0, k, i, m, b, ka, kc;
  int par = 0, always = lab_par_always;
  lab_par_always = 0;
  struct timespec t0;
  lab_cell *g = lab_dup(f);
  ${T} r;
  clock_gettime(CLOCK_MONOTONIC, &t0);
  if (always) t0.tv_sec -= 3600;
  lab__split = 0; lab__split_hi = 1; lab__split2 = 0; lab__split2_hi = 1; lab__seen = -1; lab__seen2 = -1;
  r = ${call("g")};
  n1 = lab__seen; m0 = lab__seen2;
  lab__split = was; lab__split2 = was2; lab__split_hi = wasH; lab__split2_hi = was2H; lab__seen = outer; lab__seen2 = outer2;
  if (n1 < 1) n1 = 1;
  if (m0 < 1) m0 = 1;
  if (lab_st != 1 || (n1 == 1 && m0 == 1)) { lab_drop(f); return r; }
  lab_st = 0;
  // The first item's second choice's others, then the first choice's others.
  ${J} a, c;
  // Many of them: some at a time (lab__plan), in one round.
  if (n1 * m0 > LAB_PAIRS) {
    a = lab_par_fjobs_${n}(f, lab__plan(n1, m0, 0, 0, 0, 0));
    lab__plan(n1, m0, a.ji, a.ih, a.jj, a.jh);
    ka = lab_par_frun_${n}(&a, &par, &t0);
    r = ka >= 0 ? a.out[ka] : ${zero(t)};
    lab_par_ffree_${n}(&a, ka >= 0 ? ka : -1);
    lab_drop(f);
    if (ka == -1) lab_st = 1;
    return r;
  }
  a = lab_par_fjobs_${n}(f, m0 - 1 + n1 - 1);
  for (b = 0, k = 1; k < m0; k++) { a.ji[b] = 0; a.jj[b] = k; b++; }
  for (i = 1; i < n1; i++) { a.ji[b] = i; a.jj[b] = 0; b++; }
  for (k = 0; k < b; k++) { a.ih[k] = a.ji[k] + 1; a.jh[k] = a.jj[k] + 1; }
  ka = lab_par_frun_${n}(&a, &par, &t0);
  if (ka == -2) { lab_par_ffree_${n}(&a, -1); lab_drop(f); return ${zero(t)}; }
  // Under each first item before the answer's, its second choice's others.
  i = ka < 0 ? n1 : a.ji[ka];
  for (m = 0, k = 1; k < i; k++) m += a.seen[m0 - 2 + k] > 1 ? a.seen[m0 - 2 + k] - 1 : 0;
  c = lab_par_fjobs_${n}(f, m);
  for (b = 0, k = 1; k < i; k++) for (int64_t q = 1; q < a.seen[m0 - 2 + k]; q++) { c.ji[b] = k; c.jj[b] = q; c.ih[b] = k + 1; c.jh[b] = q + 1; b++; }
  kc = lab_par_frun_${n}(&c, &par, &t0);
  if (kc == -2) { lab_par_ffree_${n}(&a, -1); lab_par_ffree_${n}(&c, -1); lab_drop(f); return ${zero(t)}; }
  if (kc >= 0) { r = c.out[kc]; lab_par_ffree_${n}(&a, -1); lab_par_ffree_${n}(&c, kc); lab_drop(f); return r; }
  lab_par_ffree_${n}(&c, -1);
  if (ka >= 0) { r = a.out[ka]; lab_par_ffree_${n}(&a, ka); lab_drop(f); return r; }
  lab_par_ffree_${n}(&a, -1);
  lab_drop(f);
  lab_st = 1;
  return ${zero(t)};
}`;
  }
  // The runs of an in-place map's slots (C201, par-columns.ts): each
  // thread takes the next RUN slots from the last down, and runs the loop
  // over them where they are. Only for an array with one holder, so that
  // each write is in place, of slots enough to be worth waking the pool.
  // Two Maps counting the same things put together (C42h, fold-chunks.ts):
  // each of b's entries added to a's, or put where a has none.
  function mergeC(t: TType): string {
    const i = t.index, T = `lab_Table_t${i}`, S = `lab_Store_t${i}`, kt = t.keyT;
    const dupK = (x: string) => (counted(kt) ? dup(kt, x) : x);
    return `static lab_cell *lab_merge_t${i}(lab_cell *a, lab_cell *b) {
  lab__reroot_t${i}((${T} *)b);
  ${S} *m = ((${T} *)b)->cur;
  for (uint32_t j = 0; j < m->cap; j++) {
    if (m->st[j] != 1) continue;
    lab_int now = lab_table_atb_t${i}(a, ${dupK("m->ks[j]")}), v = lab_int_dup(m->vs[j]);
    if (lab_st) lab_st = 0; else v = lab_int_add(now, v);
    a = lab_table_put_t${i}(a, ${dupK("m->ks[j]")}, v);
  }
  lab_drop(b);
  return a;
}`;
  }
  // A fold counting into a Map (C42h): its array's items in runs from the
  // last, as the fold meets them, each thread counting its runs by the
  // fold's own loop (gi, from empty) and adding them into its Map; the
  // threads' Maps then added together: a hash table's by mergeC, a
  // tree's by its compiled join (scalar.ts treeJoin). Under some runs'
  // worth, in turn.
  function chunkedC(): string[] {
    const ts = [...tables.values()].filter((t) => [...chunked].some(([gi, ji]) => ji === null && (funcs[gi].result as TType).index === t.index));
    return [...ts.map(mergeC), ...[...chunked].map(([gi, ji]) => chunksC(gi, ji))];
  }
  function chunksC(gi: number, ji: number | null): string {
    const g = funcs[gi], at = g.params[0] as AType, merge = ji === null ? `lab_merge_t${(g.result as TType).index}` : names.get(ji)!, nm = names.get(gi)!, V = aname.get(at.key)!.view, J = `lab_chunks_job_${gi}`;
    return `typedef struct { ${V} xs; int64_t n, next, chunk; int slots; lab_cell *out[17]; } ${J};
static void lab_chunks_work_${gi}(void *p) {
  ${J} *j = p;
  ${V} *v = &j->xs;
  int s = __atomic_fetch_add(&j->slots, 1, __ATOMIC_RELAXED);
  lab_cell *acc = 0;
  int64_t k;
  while ((k = __atomic_fetch_add(&j->next, j->chunk, __ATOMIC_RELAXED)) < j->n) {
    int64_t hi = j->n - k, lo = hi > j->chunk ? hi - j->chunk : 0;
    lab_cell *r = ${nm}(lab__view_a${at.index}(lab_dup(v->b), v->s + (uint32_t)lo, (uint32_t)(hi - lo)));
    acc = acc ? ${merge}(acc, r) : r;
    if (lab_on_pool) __atomic_fetch_add(&lab_par_items, hi - lo, __ATOMIC_RELAXED);
  }
  j->out[s] = acc;
}
static lab_cell *lab_par_chunks_${gi}(${V} xs) {
  int64_t n = xs.n;
  int always = lab_par_always;
  int64_t chunk = lab_par_runs ? lab_par_runs : 16384;
  lab_par_always = 0; lab_par_runs = 0;
  if ((n < 16 * chunk && !always) || !lab_pool_ready()) return ${nm}(xs);
  size_t mk = lab_mk_n;
  lab_share_no = 0;
  lab_share(xs.b);
  lab_shared();
  if (lab_share_no) { lab_unshare(mk); return ${nm}(xs); }
  ${J} j = { xs, n, 0, chunk, 0, { 0 } };
  lab_pool_run(lab_chunks_work_${gi}, &j);
  lab_unshare(mk);
  lab_cell *acc = 0;
  for (int s = 0; s < j.slots; s++) if (j.out[s]) acc = acc ? ${merge}(acc, j.out[s]) : j.out[s];
  lab_drop(xs.b);
  return acc;
}`;
  }
  function rangeC(gi: number, view: string, fuelled: boolean): string {
    return `static void lab_range_work_${gi}(void *p) {
  lab_range_job *j = p;
  int64_t k;
  while ((k = __atomic_fetch_add(&j->next, LAB_RUN, __ATOMIC_RELAXED)) < j->n) {
    int64_t hi = j->n - k, lo = hi > LAB_RUN ? hi - LAB_RUN : 0;
    ${names.get(gi)}(lo, hi, *(${view} *)j->a, 0);
    if (lab_on_pool) __atomic_fetch_add(&lab_par_items, hi - lo, __ATOMIC_RELAXED);
  }
}
static int lab_range_${gi}(int64_t n, ${view} a) {
  if (n < 16 * LAB_RUN || a.b->rc != 1${fuelled ? " || lab_fuel != INFINITY" : ""} || !lab_pool_ready()) return 0;
  lab_range_job j = { &a, n, 0 };
  lab_pool_run(lab_range_work_${gi}, &j);
  return 1;
}`;
  }

  function parC(p: { n: number; ta: AType; tf: FType; to: AType; job: ParJob; tj?: FType }, stops: boolean, fuelled: boolean): string {
    const { n, ta, tf, to, job, tj } = p, keep = job !== "map", fold = folds(job), tests = job === "all" || job === "any" || job === "first", J = `lab_par_job_${n}`, Ti = ty(ta.item), out = keep ? tf.result : to.item, To = ty(out);
    const decides = (x: string) => (job === "all" ? `!${x}` : x);
    const vi = aname.get(ta.key)!, vo = aname.get(to.key)!;
    const R = (tests && job !== "first") || fold ? ty(tf.result) : vo.view;
    const rd = ta.item === "int" ? `lab__rd_a${ta.index}(b, v->s + (uint32_t)k)` : `b->it[v->s + (uint32_t)k]`;
    const failed = `lab_st${fuelled ? " || lab_fuel != INFINITY" : ""}`;
    // While the threads run the items, what they share isn't counted at
    // all (lab_freeze, as a count's job, I216): else every item took and
    // gave back counts of the map's closure and what it captured,
    // atomically, on the same few cells from every thread (moths: about
    // 4.8 a moth each way, GAPS.md game round 1 M3, G3c). Answers that
    // hold cells (the greenhouse's things, C266) then take the counts of
    // what they keep of it (lab__hold).
    // A test that decides (C202c) says so in stop, the highest such slot,
    // the first in order: a thread past it takes no more items.
    // The threads take the items in runs, the last first (G3c): one
    // count taken from the shared next per run, not per item, and each
    // thread's answers side by side, not interleaved with another's. A
    // run is an eighth of a thread's share, so a slow run still leaves
    // others to balance it. What a thread ran is told once, at its end.
    // An item that stops the thread (a jump to lab_stop_at) leaves the
    // rest of its run undone, as failed: they are run here, in turn.
    return `typedef struct { lab_cell *f; ${Ti} *in; ${To} *out; char *bad; int64_t next, run${tests ? ", stop" : ""}; } ${J};
static void lab_par_one_${n}(${J} *j, int64_t k) {
  lab_cell *f = lab_dup(j->f);
  j->out[k] = ((${fname.get(tf.key)})((lab_closure *)f)->code)(f, ${dup(ta.item, "j->in[k]")});
}
static void lab_par_work_${n}(void *p) {
  ${J} *j = p;
  volatile int64_t k, hi, lo, done = 0;${stops ? `
  jmp_buf here, *was = lab_stop_at;
  if (setjmp(here)) lab_st = 0;
  lab_stop_at = &here;` : ""}
  while ((hi = __atomic_fetch_sub(&j->next, j->run, __ATOMIC_RELAXED)) > 0) {
    lo = hi > j->run ? hi - j->run : 0;
    for (k = hi; k-- > lo;) {${tests ? `
      if (k < __atomic_load_n(&j->stop, __ATOMIC_RELAXED)) break;` : ""}
      lab_par_one_${n}(j, k);
      if (${failed}) { if (lab_st >= 2) { lab_drop(lab_reason); lab_reason = 0; } lab_st = 0;${fuelled ? " lab_fuel = INFINITY;" : ""} }
      else {
        j->bad[k] = 0; done++;${tests ? `
        if (${decides("j->out[k]")}) { int64_t s = __atomic_load_n(&j->stop, __ATOMIC_RELAXED); while (s < k && !__atomic_compare_exchange_n(&j->stop, &s, k, 0, __ATOMIC_RELAXED, __ATOMIC_RELAXED)); }` : ""}
      }
    }
  }
  if (lab_on_pool && done) __atomic_fetch_add(&lab_par_items, done, __ATOMIC_RELAXED);${stops ? `
  lab_stop_at = was;` : ""}
}
// What the map shares (its function, its items through xs) is held till
// it is counted by one thread again (lab_unshare).
static ${R} lab_par_map_in_${n}(${vi.view} xs, lab_cell *f${fold ? `, ${ty(tf.result)} z` : ""}${tj ? ", lab_cell *jf" : ""});
static ${R} lab_par_map_${n}(${vi.view} xs, lab_cell *f${fold ? `, ${ty(tf.result)} z` : ""}${tj ? ", lab_cell *jf" : ""}) {
  size_t mk = lab_mk_n;
  lab_cell *hx = lab_dup(xs.b), *hf = lab_dup(f);
  ${R} r = lab_par_map_in_${n}(xs, f${fold ? ", z" : ""}${tj ? ", jf" : ""});
  lab_unshare(mk);
  lab_drop(hx); lab_drop(hf);
  return r;
}
// How many items a run of it did far quicker than is worth sharing: runs of
// no more don't ask the clock, but for one in sixteen (I5001: a map over
// five planets, 5,000,000 runs, asked it four times a run). Kept by the
// function mapped, as others map the same types (I2016: a list of ones made
// in no time kept the next fifteen maps as long as it, 7 ms each, here).
static struct { void (*code)(void); int64_t n; unsigned tick; } lab_par_quick_${n}[8];
static ${R} lab_par_map_in_${n}(${vi.view} xs, lab_cell *f${fold ? `, ${ty(tf.result)} z` : ""}${tj ? ", lab_cell *jf" : ""}) {
  int always = lab_par_always, per = lab_par_runs ? lab_par_runs : 8;
  lab_par_always = 0; lab_par_runs = 0;
  void (*code)(void) = ((lab_closure *)f)->code;
  int at = (int)((uintptr_t)code >> 4 & 7);
  int quick = lab_in_par || (!always && lab_par_quick_${n}[at].code == code && xs.n <= lab_par_quick_${n}[at].n && (++lab_par_quick_${n}[at].tick & 15));
  ${vi.view} *v = &xs;
  ${vi.buf} *b = (${vi.buf} *)v->b;
  int64_t n = v->n, left = n, k;
${job === "map" ? `  // Already on the threads (a map inside a map's item, moths' cells
  // around a moth, GAPS.md game round 1 M1): nothing can be shared, so
  // the items in turn, the first first as below (C408), with nothing put
  // aside. The same with no threads to share them with, and where the
  // last runs were quick.
  if (quick || !lab_pool_ready()) {
    ${To} lab_par_sm[16];
    ${To} *lab_par_o = n <= 16 ? lab_par_sm : malloc((size_t)n * sizeof(${To}));
    if (!lab_par_o) lab_oom();
    for (k = 0; k < n; k++) {
      lab_cell *g = lab_dup(f);
      lab_par_o[k] = ((${fname.get(tf.key)})((lab_closure *)g)->code)(g, ${dup(ta.item, rd)});
      if (lab_st) {
        ${counted(out) ? `for (int64_t m = 0; m < k; m++) ${drop(out, "lab_par_o[m]")}
        ` : ""}if (lab_par_o != lab_par_sm) free(lab_par_o);
        lab_drop(xs.b); lab_drop(f);
        return (${vo.view}){ 0 };
      }
    }
    lab_drop(xs.b); lab_drop(f);
    ${vo.buf} *r = lab__buf_a${to.index}((uint32_t)n, 0);
    for (k = 0; k < n; k++) r->it[r->lo + (uint32_t)k] = lab_par_o[k];
    if (lab_par_o != lab_par_sm) free(lab_par_o);
    return lab__view_a${to.index}((lab_cell *)r, r->lo, (uint32_t)n);
  }
` : ""}  ${J} j = { f, malloc((size_t)(n ? n : 1) * sizeof(${Ti})), malloc((size_t)(n ? n : 1) * sizeof(${To})), malloc((size_t)(n ? n : 1)), 0, 1${tests ? ", -1" : ""} };
  struct timespec t0;
  if (!j.in || !j.out || !j.bad) lab_oom();
  for (k = 0; k < n; k++) j.in[${!fold ? "n - 1 - k" : "k"}] = ${dup(ta.item, rd)};
  lab_drop(xs.b);
  memset(j.bad, 1, (size_t)n);
  if (!quick) clock_gettime(CLOCK_MONOTONIC, &t0);
  if (always) t0.tv_sec -= 3600;
  while (left > 0) {
    lab_par_one_${n}(&j, left - 1);
    if (lab_st) { k = left - 1; goto failed; }
    j.bad[--left] = 0;${tests ? `
    if (${decides("j.out[left]")}) { k = left; goto found; }` : ""}
    if (!quick && left > 0 && !((n - left) & (n - left - 1)) && lab_par_ahead(&t0, n - left, n)) break;
  }
  // (Sixteen times the time taken still under the millisecond.)
  if (!quick && !always) { lab_par_quick_${n}[at].code = code; lab_par_quick_${n}[at].n = left == 0 && !lab_par_ahead(&t0, 1, 16) ? n : 0; }
  if (left > 0${fuelled ? " && lab_fuel == INFINITY" : ""} && lab_pool_ready()) {
    lab_share_no = 0;
    lab_share(f);
    for (k = 0; k < left; k++) ${share(ta.item, "j.in[k]")}
    lab_shared();
    if (!lab_share_no) {
      j.next = left; j.run = left / (per * ((int64_t)lab_pool_n + 1)); if (j.run < 1) j.run = 1;
      lab_freeze(); lab_pool_run(lab_par_work_${n}, &j); lab_thaw();${counted(out) ? `
      for (k = 0; k < left; k++) if (!j.bad[k]) ${hold(out, "j.out[k]")}
      lab__held();` : ""}
    }
  }
${tests ? `  for (k = left - 1; k >= 0; k--) {
    if (j.bad[k]) {
      lab_par_one_${n}(&j, k);
      if (lab_st) goto failed;
      j.bad[k] = 0;
    }
    if (${decides("j.out[k]")}) goto found;
  }
found:${job === "first" ? `
  ${vo.buf} *r = lab__buf_a${to.index}(k >= 0 ? 1 : 0, 0);
  if (k >= 0) r->it[r->lo] = ${dup(ta.item, "j.in[k]")};` : ""}
  ${counted(ta.item) ? `for (int64_t m = 0; m < n; m++) ${drop(ta.item, "j.in[m]")}\n  ` : ""}free(j.in); free(j.out); free(j.bad);
  lab_drop(f);
  return ${job === "first" ? `lab__view_a${to.index}((lab_cell *)r, r->lo, k >= 0 ? 1 : 0)` : job === "all" ? "k < 0" : "k >= 0"};` : `  for (k = left - 1; k >= 0; k--) {
    if (!j.bad[k]) continue;
    lab_par_one_${n}(&j, k);
    if (lab_st) goto failed;
    j.bad[k] = 0;
  }
${fold ? `  for (k = n; k-- > 0;) z = ${tj ? `((${fname.get(tj.key)})((lab_closure *)lab_dup(jf))->code)(jf, z, j.out[k])` : job === "add" ? "lab_int_add(z, j.out[k])" : `lab_int_less(lab_int_dup(${job === "max" ? "z" : "j.out[k]"}), lab_int_dup(${job === "max" ? "j.out[k]" : "z"})) ? (lab_int_drop(z), j.out[k]) : (lab_int_drop(j.out[k]), z)`};
  ${counted(ta.item) ? `for (k = 0; k < n; k++) ${drop(ta.item, "j.in[k]")}\n  ` : ""}free(j.in); free(j.out); free(j.bad);
  lab_drop(f);${tj ? "\n  lab_drop(jf);" : ""}
  return z;` : `${keep ? `  int64_t m = 0;
  for (k = 0; k < n; k++) if (j.out[k]) m++;
  ${vo.buf} *r = lab__buf_a${to.index}((uint32_t)m, 0);
  m = 0;
  for (k = n; k-- > 0;) if (j.out[k]) { r->it[r->lo + (uint32_t)m] = ${dup(ta.item, "j.in[k]")}; m++; }` : `  ${vo.buf} *r = lab__buf_a${to.index}((uint32_t)n, 0);
  for (k = 0; k < n; k++) r->it[r->lo + (uint32_t)k] = j.out[n - 1 - k];`}
  ${counted(ta.item) ? `for (k = 0; k < n; k++) ${drop(ta.item, "j.in[k]")}\n  ` : ""}free(j.in); free(j.out); free(j.bad);
  lab_drop(f);
  return lab__view_a${to.index}((lab_cell *)r, r->lo, (uint32_t)${keep ? "m" : "n"});`}`}
failed:${fold ? `
  ${drop(tf.result, "z")}` : ""}${tj ? `
  lab_drop(jf);` : ""}
  ${counted(out) ? `for (int64_t m = 0; m < n; m++) if (m != k && !j.bad[m]) ${drop(out, "j.out[m]")}\n  ` : ""}${counted(ta.item) ? `for (int64_t m = 0; m < n; m++) ${drop(ta.item, "j.in[m]")}\n  ` : ""}free(j.in); free(j.out); free(j.bad);
  lab_drop(f);
  return ${tj ? `(${ty(tf.result)}){0}` : R === vo.view ? `(${R}){ 0 }` : "0"};
}`;
  }

  function arrayC(a: AType): string[] {
    const fns = [...arrayFns].filter((f) => ARRAY_FN.test(f) && Number(ARRAY_FN.exec(f)![2]) === a.index);
    if (!fns.length) return [];
    const { view: V, buf: B } = aname.get(a.key)!, T = ty(a.item), i = a.index;
    const tb = tnum.get(`buf ${a.key}`);
    const cp = (x: string) => (counted(a.item) ? dup(a.item, x) : x);
    const l = a.list && (() => { const d = a.list!, tag = d.cases.findIndex((c) => c.fields.length > 0); return { cons: cname(d, tag), nil: cname(d, 1 - tag), type: tnum.get(d.key)!, tag, head: d.cases[tag].fields.findIndex((x) => x.t !== d) }; })();
    // Ints a byte a slot (L189f2): 16 or more Ints all 0 to 255 are kept as
    // bytes, and a buffer of them is copied wide when an Int that isn't a
    // byte goes in. Read (rd) and written (wr) through these; other arrays
    // as plain slots.
    const bytes = a.item === "int";
    // Kept as columns (colsOf): an item read field by field, made whole.
    const cols = colsOf.has(a.key), nf = cols ? (a.item as RType).fields.length : 0;
    const at = (b: string, k: string, f: number) => (cols ? colAt(a, b, k, f) : `${b}->it[${k}].f${f}`);
    const rd = (b: string, k: string) => (bytes ? `lab__rd_a${i}(${b}, ${k})` : cols ? `((${T}){ ${[...Array(nf).keys()].map((f) => at(b, k, f)).join(", ")} })` : `${b}->it[${k}]`);
    const wr = (b: string, k: string, x: string) => (bytes ? `lab__wr_a${i}(${b}, ${k}, ${x});` : cols ? `{ ${T} lab_w = ${x}; ${[...Array(nf).keys()].map((f) => `${at(b, k, f)} = lab_w.f${f};`).join(" ")} }` : `${b}->it[${k}] = ${x};`);
    // In place only where x fits the buffer.
    const fits = (b: string, x: string) => (bytes ? ` && (!${b}->bytes || LAB_IS_BYTE(${x}))` : "");
    // A view is a value (C327c): the buffer it reads, where it starts and
    // how many items; only the buffer is a counted cell.
    const buf = (v: string) => `((${B} *)${v}.b)`;
    const why = (x: keyof typeof WHY_C) => (notes ? ` ${WHY_C[x]}` : "");
    const out = [`// Array ${i}: of ${T}.
static inline ${V} lab__view_a${i}(lab_cell *b, uint32_t s, uint32_t n) { return (${V}){ b, s, n }; }${bytes ? `
#define LAB_IS_BYTE(x) (LAB_IS_SMALL(x) && LAB_VAL(x) >= 0 && LAB_VAL(x) <= 255)
static inline lab_int lab__rd_a${i}(${B} *b, uint32_t k) { return b->bytes ? LAB_SMALL(((uint8_t *)b->it)[k]) : b->it[k]; }
static inline void lab__wr_a${i}(${B} *b, uint32_t k, lab_int x) { if (b->bytes) ((uint8_t *)b->it)[k] = (uint8_t)LAB_VAL(x); else b->it[k] = x; }` : ""}
// A buffer of n slots in its middle, with room for as many again on each
// side${bytes ? ", a byte each when `small`" : ""}.
static ${B} *lab__buf_a${i}(uint32_t n, int small) {
  uint32_t room = n > 4 ? n : 4;
  if ((uint64_t)n + 2 * (uint64_t)room > UINT32_MAX) lab_oom();
  ${B} *b = lab_new(sizeof(${B}) + ((size_t)n + 2 * (size_t)room) * (small ? 1 : sizeof(${T})), ${tb}, 0);
  b->lo = room; b->hi = room + n; b->cap = n + 2 * room;${bytes ? "\n  b->bytes = (uint8_t)small;" : "\n  (void)small;"}
  return b;
}
// A copy of n items of buffer src from s (bytes still if \`small\`).
static ${V} lab__copy_a${i}(${B} *src, uint32_t s, uint32_t n, int small) {
  ${notes ? `${WHY_C.copied}
  ` : ""}${B} *b = lab__buf_a${i}(n, small);
  ${bytes ? `if (!small && !src->bytes) { lab_int *from = src->it + s, *to = b->it + b->lo; for (uint32_t k = 0; k < n; k++) to[k] = ${cp("from[k]")}; }
  else ` : ""}for (uint32_t k = 0; k < n; k++) ${wr("b", "b->lo + k", cp(rd("src", "s + k")))}
  return lab__view_a${i}((lab_cell *)b, b->lo, n);
}`];
    // (A replace in an open array falls back on the plain one.)
    const has = (op: string) => arrayFns.has(`array.${op}.a${i}`) || (op === "replaceAt" && arrayFns.has(`array.putOpen.a${i}`));
    // Field by field (columns.ts, C60): a field of the item at k read; the
    // fields named written into the item at k, in place where nothing else
    // counts the buffer, else in a copy; n items made to be written so.
    if (isRecord(a.item)) {
      const r = a.item;
      for (const fn of fns) {
        const m = COL_FN.exec(fn);
        if (!m) continue;
        if (m[1] === "new") out.push(`static ${V} lab_array_cnew_a${i}(lab_int n) {
  uint32_t m = LAB_IS_SMALL(n) && LAB_VAL(n) > 0 ? (uint32_t)LAB_VAL(n) : 0;
  lab_int_drop(n);
  ${B} *b = lab__buf_a${i}(m, 0);
  ${cols ? [...Array(nf).keys()].map((f) => `memset(&${at("b", "b->lo", f)}, 0, (size_t)m * 8);`).join(" ") : `memset(&b->it[b->lo], 0, (size_t)m * sizeof(${T}));`}
  return lab__view_a${i}((lab_cell *)b, b->lo, m);
}`);
        // A read borrows its array and index (the caller drops them).
        else if (m[1] === "length") out.push(`static inline lab_int lab_array_clength_a${i}(${V} a) { return LAB_SMALL(a.n); }`);
        else if (m[2] !== undefined) {
          const ft = r.fields[Number(m[2])].t;
          out.push(`static inline ${ty(ft)} lab_array_cget${m[2]}_a${i}(${V} a, lab_int k) {
  ${ty(ft)} x = ${at(buf("a"), "a.s + LAB_VAL(k)", Number(m[2]))};
  ${counted(ft) ? `${dup(ft, "x")};` : ""}
  return x;
}`);
        } else {
          const ks = m[3]!.split("_").map(Number);
          const write = (b: string, k0: string) => ks.map((k, j) => { const it = at(b, k0, k); return counted(r.fields[k].t) ? `{ ${ty(r.fields[k].t)} old = ${it}; ${it} = x${j}; ${drop(r.fields[k].t, "old")} }` : `${it} = x${j};`; }).join(" ");
          out.push(`static inline ${V} lab_array_cset${m[3]}_a${i}(${V} a, lab_int k, ${ks.map((k, j) => `${ty(r.fields[k].t)} x${j}`).join(", ")}) {
  uint32_t at = (uint32_t)LAB_VAL(k);
  lab_int_drop(k);
  if (a.b->rc != 1) {${why("held")} ${V} c = lab__copy_a${i}(${buf("a")}, a.s, a.n, 0); lab_drop(a.b); a = c; }
  ${write(buf("a"), "a.s + at")}
  return a;
}`);
        }
      }
    }
    if (has("empty")) out.push(`static ${V} lab_array_empty_a${i}(void) { return lab__view_a${i}((lab_cell *)lab__buf_a${i}(0, 0), 4, 0); }`);
    if (has("ofItems")) out.push(`static ${V} lab_array_ofItems_a${i}(${T} const *xs, uint32_t n) {
  int small = 1;${bytes ? `
  for (uint32_t k = 0; k < n; k++) if (!LAB_IS_BYTE(xs[k])) small = 0;` : ""}
  ${B} *b = lab__buf_a${i}(n, ${bytes ? "small && n >= 16" : "0"});
  (void)small;
  for (uint32_t k = 0; k < n; k++) { ${wr("b", "b->lo + k", "xs[k]")} }
  return lab__view_a${i}((lab_cell *)b, b->lo, n);
}`);
    if (has("concat")) out.push(`static ${V} lab_array_concat_a${i}(${V} a, ${V} c) {
  if (!c.n) { lab_drop(c.b); return a; }
  if (!a.n) { lab_drop(a.b); return c; }
  if ((uint64_t)a.n + c.n > UINT32_MAX) lab_oom();
  ${B} *x = ${buf("a")}, *y = ${buf("c")}, *b = lab__buf_a${i}(a.n + c.n, ${bytes ? "x->bytes && y->bytes" : "0"});
  for (uint32_t k = 0; k < a.n; k++) { ${wr("b", "b->lo + k", cp(rd("x", "a.s + k")))} }
  for (uint32_t k = 0; k < c.n; k++) { ${wr("b", "b->lo + a.n + k", cp(rd("y", "c.s + k")))} }
  lab_drop(a.b); lab_drop(c.b);
  return lab__view_a${i}((lab_cell *)b, b->lo, a.n + c.n);
}`);
    if (has("of") || has("ofBytes")) out.push(`static ${V} lab_array_of_a${i}(lab_cell *l) {
  uint32_t n = 0;
  int small = 1;
  for (lab_cell *p = l; p->tag == ${l!.tag}; p = ((${l!.cons} *)p)->f${1 - l!.head}) { n++;${bytes ? ` if (!LAB_IS_BYTE(((${l!.cons} *)p)->f${l!.head})) small = 0;` : ""} }
  ${B} *b = lab__buf_a${i}(n, ${bytes ? "small && n >= 16" : "0"});
  (void)small;
  uint32_t k = b->lo;
  for (lab_cell *p = l; p->tag == ${l!.tag}; p = ((${l!.cons} *)p)->f${1 - l!.head}) { ${wr("b", "k", cp(`((${l!.cons} *)p)->f${l!.head}`))} k++; }
  lab_drop(l);
  return lab__view_a${i}((lab_cell *)b, b->lo, n);
}`);
    // A file's bytes (C350), as they are, a byte a slot: given the Bytes's
    // cell, which it takes; a list (Bytes made in the code) as \`of\` does.
    if (has("ofBytes")) out.push(`static ${V} lab_array_ofBytes_a${i}(${sname.get(BYTES_T)} bs) {
  lab_cell *c = bs.f0;
  if (c->type != LAB_BYTES_T || ((lab_bytes *)c)->n < 16) { lab_cell *l = lab_dup(lab__bytes_list(c)); lab_drop(c); return lab_array_of_a${i}(l); }
  uint32_t n = ((lab_bytes *)c)->n;
  ${B} *b = lab__buf_a${i}(n, 1);
  memcpy((uint8_t *)b->it + b->lo, ((lab_bytes *)c)->b, n);
  lab_drop(c);
  return lab__view_a${i}((lab_cell *)b, b->lo, n);
}`);
    // 0 to n − 1 (C207b), as `array of` makes it from range(n)'s list.
    if (has("range")) out.push(`static ${V} lab_array_range_a${i}(lab_int x) {
  int64_t n = lab__clamp(x);
  lab_int_drop(x);
  if (n < 0) n = 0;
  if (n > UINT32_MAX) lab_oom();
  ${B} *b = lab__buf_a${i}((uint32_t)n, ${bytes ? "n >= 16 && n <= 256" : "0"});
  for (uint32_t k = 0; k < (uint32_t)n; k++) ${wr("b", "b->lo + k", "LAB_SMALL((int64_t)k)")}
  return lab__view_a${i}((lab_cell *)b, b->lo, (uint32_t)n);
}`);
    // n copies of x (written-arrays.ts), which it takes.
    if (has("copies")) out.push(`static ${V} lab_array_copies_a${i}(lab_int c, ${T} x) {
  int64_t n = lab__clamp(c);
  lab_int_drop(c);
  if (n < 0) n = 0;
  if (n > UINT32_MAX) lab_oom();
  ${B} *b = lab__buf_a${i}((uint32_t)n, ${bytes ? "n >= 16 && LAB_IS_BYTE(x)" : "0"});
  ${bytes ? `if (b->bytes) memset((uint8_t *)b->it + b->lo, (int)LAB_VAL(x), (size_t)n);
  else ` : ""}for (uint32_t k = 0; k < (uint32_t)n; k++) { ${wr("b", "b->lo + k", cp("x"))} }
  ${counted(a.item) ? drop(a.item, "x") : ""}
  return lab__view_a${i}((lab_cell *)b, b->lo, (uint32_t)n);
}`);
    if (has("rangeF")) out.push(`static ${V} lab_array_rangeF_a${i}(double x) {
  double m = x != x || x <= 0 ? 0 : floor(x);
  if (m > UINT32_MAX) lab_oom();
  uint32_t n = (uint32_t)m;
  ${B} *b = lab__buf_a${i}(n, 0);
  for (uint32_t k = 0; k < n; k++) ${wr("b", "b->lo + k", "(double)k")}
  return lab__view_a${i}((lab_cell *)b, b->lo, n);
}`);
    if (has("items")) out.push(`static lab_cell *lab_array_items_a${i}(${V} a) {
  ${B} *b = ${buf("a")};
  lab_cell *acc = &${l!.nil};
  for (uint32_t k = a.n; k-- > 0;) { ${l!.cons} *c = lab_new(sizeof(${l!.cons}), ${l!.type}, ${l!.tag}); c->f${l!.head} = ${cp(rd("b", "a.s + k"))}; c->f${1 - l!.head} = acc; acc = (lab_cell *)c; }
  lab_drop(a.b);
  return acc;
}`);
    // The item at k replaced (C93c): in place when no other view holds the
    // buffer (Perceus's reuse), else in a copy; the array as it is outside
    // it.
    const dropX = (x: string) => (counted(a.item) ? drop(a.item, x) : "");
    if (has("replaceAt")) out.push(`static inline ${V} lab_array_replaceAt_a${i}(${V} a, lab_int k, ${T} x) {
  if (!LAB_IS_SMALL(k) || LAB_VAL(k) < 0 || LAB_VAL(k) >= (int64_t)a.n) { lab_int_drop(k); ${dropX("x")} return a; }
  uint32_t at = (uint32_t)LAB_VAL(k);
  ${B} *b = ${buf("a")};
  if (a.b->rc == 1${fits("b", "x")}) { ${T} old = ${rd("b", "a.s + at")}; ${wr("b", "a.s + at", "x")} ${dropX("old")} (void)old; return a; }${why("held")}
  ${V} r = lab__copy_a${i}(b, a.s, a.n, ${bytes ? "b->bytes && LAB_IS_BYTE(x)" : "0"});
  ${B} *c = ${buf("r")};
  ${T} old = ${rd("c", "r.s + at")};
  ${wr("c", "r.s + at", "x")}
  ${dropX("old")} (void)old;
  lab_drop(a.b);
  return r;
}`);
    // An array a loop keeps open (func, `opened`): where its items are, as
    // bytes or wide, and whether nobody else holds it.
    // (Kept as columns, which is known only once every function is
    // printed: the plain read and replace.)
    if (has("open") && cols) out.push(`typedef struct { int32_t own; } lab_open_a${i};
static inline lab_open_a${i} lab_array_open_a${i}(${V} a) { (void)a; return (lab_open_a${i}){ 0 }; }`);
    if (has("itemOpen") && cols) out.push(`static LAB_INLINE ${T} lab_array_itemOpen_a${i}(${V} a, lab_open_a${i} o, int64_t k) { (void)o; return ${cp(rd(buf("a"), "a.s + k"))}; }`);
    if (has("putOpen") && cols) out.push(`static inline void lab_array_putOpen_a${i}(${V} *a, lab_open_a${i} *o, int64_t k, ${T} x) { (void)o; *a = lab_array_replaceAt_a${i}(*a, LAB_SMALL(k), x); }`);
    if (has("open") && !cols) out.push(`typedef struct { ${T} *it;${bytes ? " uint8_t *by;" : ""} int32_t own; } lab_open_a${i};
static inline lab_open_a${i} lab_array_open_a${i}(${V} a) {
  ${B} *b = ${buf("a")};
  return (lab_open_a${i}){ ${bytes ? "b->bytes ? 0 : b->it + a.s, b->bytes ? (uint8_t *)b->it + a.s : 0" : "b->it + a.s"}, a.b->rc == 1 };
}`);
    if (has("itemOpen") && !cols) out.push(`static LAB_INLINE ${T} lab_array_itemOpen_a${i}(${V} a, lab_open_a${i} o, int64_t k) { (void)a; return ${cp(bytes ? "(o.by ? LAB_SMALL(o.by[k]) : o.it[k])" : "o.it[k]")}; }`);
    if (has("putOpen") && !cols) out.push(`typedef struct { ${V} a; lab_open_a${i} o; } lab_opened_a${i};
static LAB_APART lab_opened_a${i} lab_array_putSlow_a${i}(${V} a, lab_int k, ${T} x) {
  a = lab_array_replaceAt_a${i}(a, k, x);
  return (lab_opened_a${i}){ a, lab_array_open_a${i}(a) };
}
static inline void lab_array_putOpen_a${i}(${V} *a, lab_open_a${i} *o, int64_t k, ${T} x) {
  if (LAB_RARE((uint64_t)k >= a->n)) { ${dropX("x")} return; }
  if (o->own${bytes ? " && (!o->by || LAB_IS_BYTE(x))" : ""}) {
    ${bytes ? "if (o->by) { o->by[k] = (uint8_t)LAB_VAL(x); return; }\n    " : ""}${T} old = o->it[k];
    o->it[k] = x;
    ${dropX("old")} (void)old;
    return;
  }
  lab_opened_a${i} r = lab_array_putSlow_a${i}(*a, LAB_SMALL(k), x);
  *a = r.a; *o = r.o;
}`);
    if (has("length")) out.push(`static lab_int lab_array_length_a${i}(${V} a) { lab_drop(a.b); return LAB_SMALL(a.n); }`);
    // Whether k is a position in the array, and item k as it is there,
    // no count taken (C265, peeked).
    if (has("has")) out.push(`static inline int lab_array_has_a${i}(${V} a, lab_int k) { return LAB_IS_SMALL(k) && LAB_VAL(k) >= 0 && LAB_VAL(k) < (int64_t)a.n; }`);
    if (has("peek")) out.push(`static inline ${T} lab_array_peek_a${i}(${V} a, lab_int k) { return ${rd(buf("a"), "a.s + LAB_VAL(k)")}; }`);
    if (has("lengthb")) out.push(`static inline lab_int lab_array_lengthb_a${i}(${V} a) { return LAB_SMALL(a.n); }`);
    // No answer past the end.
    if (has("at")) out.push(`static ${T} lab_array_at_a${i}(${V} a, lab_int k) {
  if (!LAB_IS_SMALL(k) || LAB_VAL(k) < 0 || LAB_VAL(k) >= (int64_t)a.n) { lab_int_drop(k); lab_drop(a.b); lab_st = 1; return ${zero(a.item)}; }
  ${T} x = ${cp(rd(buf("a"), "a.s + LAB_VAL(k)"))};
  lab_drop(a.b);
  return x;
}`);
    // Item k, or no answer past the end, the array lent (C58l).
    if (has("atb")) out.push(`static inline ${T} lab_array_atb_a${i}(${V} a, lab_int k) {
  if (!LAB_IS_SMALL(k) || LAB_VAL(k) < 0 || LAB_VAL(k) >= (int64_t)a.n) { lab_int_drop(k); lab_st = 1; return ${zero(a.item)}; }
  return ${cp(rd(buf("a"), "a.s + LAB_VAL(k)"))};
}`);
    // Item k where k is known to be in the array (equal and compare's loop).
    if (has("itemb")) out.push(`static LAB_INLINE ${T} lab_array_itemb_a${i}(${V} a, int64_t k) { return ${cp(rd(buf("a"), "a.s + k"))}; }`);
    if (has("getb")) out.push(`static inline ${T} lab_array_getb_a${i}(${V} a, lab_int k) { return ${cp(rd(buf("a"), "a.s + LAB_VAL(k)"))}; }`);
    if (has("get")) out.push(`static ${T} lab_array_get_a${i}(${V} a, lab_int k) {
  ${T} x = ${cp(rd(buf("a"), "a.s + LAB_VAL(k)"))};
  lab_drop(a.b);
  return x;
}`);
    // The first item; none when empty (C30d).
    if (has("first")) out.push(`static ${T} lab_array_first_a${i}(${V} a) {
  if (a.n == 0) { lab_drop(a.b); lab_st = 1; return ${zero(a.item)}; }
  ${T} x = ${cp(rd(buf("a"), "a.s"))};
  lab_drop(a.b);
  return x;
}`);
    // The items after the first, on the same buffer: the view moves on.
    if (has("rest")) out.push(`static inline ${V} lab_array_rest_a${i}(${V} a) { if (a.n) { a.s++; a.n--; } return a; }`);
    // count items from from, each clamped to the array, on the same
    // buffer (C221).
    if (has("slice")) out.push(`static ${V} lab_array_slice_a${i}(${V} a, lab_int f, lab_int c) {
  int64_t n = a.n;
  int64_t from = LAB_IS_SMALL(f) ? LAB_VAL(f) : (LAB_BIG(f)->neg ? 0 : n), count = LAB_IS_SMALL(c) ? LAB_VAL(c) : (LAB_BIG(c)->neg ? 0 : n);
  lab_int_drop(f); lab_int_drop(c);
  if (from < 0) from = 0;
  if (from > n) from = n;
  if (count < 0) count = 0;
  if (count > n - from) count = n - from;
  a.s += (uint32_t)from; a.n = (uint32_t)count;
  return a;
}`);
    // push at the front: into the free slot before the start when no other
    // view has taken it, else a copy with room on both sides. A buffer
    // other threads may hold is copied: they'd take the same slot (I1606).
    if (has("pushFront")) out.push(`static ${V} lab_array_pushFront_a${i}(${V} a, ${T} x) {
  ${B} *b = ${buf("a")};
  if (a.s == b->lo && a.s > 0${threads ? " && (int32_t)b->h.rc > 0" : ""}${fits("b", "x")}) { --b->lo; ${wr("b", "b->lo", "x")} a.s--; a.n++; return a; }${why("front")}
  ${V} r = lab__copy_a${i}(b, a.s, a.n, ${bytes ? "b->bytes && LAB_IS_BYTE(x)" : "0"});
  ${B} *c = ${buf("r")};
  --c->lo; ${wr("c", "c->lo", "x")} r.s--; r.n++;
  lab_drop(a.b);
  return r;
}`);
    if (has("push")) out.push(`static ${V} lab_array_push_a${i}(${V} a, ${T} x) {
  ${B} *b = ${buf("a")};
  uint32_t end = a.s + a.n;
  if (end == b->hi && end < b->cap${threads ? " && (int32_t)b->h.rc > 0" : ""}${fits("b", "x")}) { ${wr("b", "end", "x")} b->hi++; a.n++; return a; }${why("end")}
  ${V} r = lab__copy_a${i}(b, a.s, a.n, ${bytes ? "b->bytes && LAB_IS_BYTE(x)" : "0"});
  ${B} *c = ${buf("r")};
  ${wr("c", "c->hi", "x")} c->hi++; r.n++;
  lab_drop(a.b);
  return r;
}`);
    return out;
  }

  function harness(): string {
    if (ints) rts.add("int.read");
    // A reader and a printer for each type an input or an answer has.
    const io: string[] = [];
    const done = new Set<string>();
    const rd = (t: LType): string => {
      if (t === "f64") return "lab_in()";
      if (t === "i32") return "(int32_t)lab_bits()";
      if (t === "int32") return "lab_i32()";
      if (t === "i64") return "(int64_t)lab_bits()";
      if (t === "int") return "lab_int_read(lab_word())";
      if (t === "text") return "lab_hex()";
      const key = (t as RType | DType).key;
      if (!done.has(key)) {
        done.add(key);
        if (isRecord(t)) {
          const n = sname.get(t.key)!;
          io.push(`static ${n} lab_read_${n}(void) { ${n} r = ${zero(t)}; ${t.fields.map((x, j) => `r.f${j} = ${rd(x.t)};`).join(" ")} return r; }`,
            `static void lab_print_${n}(${n} r) { ${t.fields.map((x, j) => `${pr(x.t, `r.f${j}`)}`).join(" ")} }`);
        } else {
          const d = t as DType, n = dname.get(d.key)!;
          // Along the last field while it is the same type, with a loop.
          const self = (j: number) => d.cases[j].fields.length > 0 && d.cases[j].fields.at(-1)!.t === d;
          const reads = d.cases.map((c, j) => {
            if (!c.fields.length) return `case ${j}: *at = &${cname(d, j)}; return top;`;
            const fs = c.fields.map((x, k) => (self(j) && k === c.fields.length - 1 ? "" : `((${cname(d, j)} *)v)->f${k} = ${rd(x.t)};`)).join(" ");
            return `case ${j}: { lab_cell *v = lab_new(sizeof(${cname(d, j)}), ${tnum.get(d.key)}, ${j}); ${fs} *at = v; ${self(j) ? `at = &((${cname(d, j)} *)v)->f${c.fields.length - 1}; break;` : "return top;"} }`;
          });
          const prints = d.cases.map((c, j) => `case ${j}: ${c.fields.map((x, k) => (self(j) && k === c.fields.length - 1 ? "" : pr(x.t, `((${cname(d, j)} *)c)->f${k}`))).join(" ")} ${self(j) ? `c = ((${cname(d, j)} *)c)->f${c.fields.length - 1}; break;` : "return;"}`);
          io.push(`static lab_cell *lab_read_${n}(void) { lab_cell *top = 0, **at = &top; for (;;) switch ((int)lab_bits()) { ${reads.join(" ")} default: exit(4); } }`,
            `static void lab_print_${n}(lab_cell *c) { for (;;) { printf(" %d", (int)c->tag); switch (c->tag) { ${prints.join(" ")} } } }`);
        }
      }
      return `lab_read_${isRecord(t) ? sname.get(t.key) : dname.get(key)}()`;
    };
    function pr(t: LType, v: string): string {
      if (t === "f64") return `lab_out(${v});`;
      if (t === "i32" || t === "int32") return `printf(" %d", (int)${v});`;
      if (t === "i64") return `printf(" %llu", (unsigned long long)${v});`;
      if (t === "int") return `{ size_t n; char *s = lab__show(${v}, &n); printf(" %s", s); free(s); }`;
      if (t === "text") return `{ printf(" x"); for (uint32_t k = 0; k < LAB_TN(${v}); k++) printf("%02x", LAB_TB(${v})[k]); }`;
      rd(t);
      return `lab_print_${isRecord(t) ? sname.get((t as RType).key) : dname.get((t as DType).key)}(${v});`;
    }
    const plain = (t: LType, seen = new Set<string>()): boolean => t === "f64" || t === "i32" || t === "int32" || t === "i64" || t === "int" || t === "text" || (typeof t === "object" && seen.has(t.key))
      || (isRecord(t) && !t.mutable && (seen.add(t.key), t.fields.every((x) => plain(x.t, seen))))
      || (isData(t) && (seen.add(t.key), t.cases.every((c) => c.fields.every((x) => plain(x.t, seen)))));
    const cases = kept.map((i) => {
      const f = funcs[i];
      if (f.inner || !plain(f.result) || !f.params.every((t) => plain(t))) return "";
      // Read in order: C doesn't say in which order a call's arguments run.
      const ins = f.params.map((t, j) => `${ty(t)} a${j} = ${rd(t)};`);
      const after = counted(f.result) ? drop(f.result, "r") : "";
      // An answer given back to the host is a boundary: an overflow in it
      // stops there (L125c2), before any of it is printed.
      const res = f.result, overflowed = res === "f64" ? ["r"] : isRecord(res) ? res.fields.flatMap((x, j) => (x.t === "f64" ? [`r.f${j}`] : [])) : [];
      const check = overflowed.length ? `if (${overflowed.map((v) => `${v} - ${v} != 0`).join(" || ")}) lab_stop(${STOPS.length - 1}); ` : "";
      const show = f.partial
        ? `if (lab_st == 1) { printf(" ?"); lab_st = 0; } else if (lab_st) { printf(" !"); ${ints ? `if (lab_st == 2) { ${pr("text", "lab_reason")} } ` : ""} lab_drop(lab_reason); lab_reason = 0; lab_st = 0; } else { ${check}${pr(f.result, "r")} ${after} }`
        : `${check}${pr(f.result, "r")} ${after}`;
      return `    case ${i}: { ${ins.join(" ")} ${ty(f.result)} r = ${names.get(i)}(${f.params.map((_, j) => `a${j}`).join(", ")}); ${show} break; }`;
    }).filter(Boolean);
    // Prototypes first: a reader may use one made after it.
    const protos = io.map((x) => `${x.slice(0, x.indexOf("{")).trim()};`);
    return `#include <string.h>
static uint64_t lab_bits(void) { unsigned long long u = 0; if (scanf("%llx", &u) != 1) return 0; return u; }
static double lab_in(void) { uint64_t u = lab_bits(); double d; memcpy(&d, &u, 8); return d; }
static int32_t lab_i32(void) { int v = 0; if (scanf("%d", &v) != 1) return 0; return (int32_t)v; }
static void lab_out(double d) { uint64_t u; memcpy(&u, &d, 8); printf(" %016llx", (unsigned long long)u); }
${ints ? `// A word, and a Text as x then its bytes in hex.
static int lab_hexd(int c) { return c <= '9' ? c - '0' : (c | 32) - 'a' + 10; }
static lab_cell *lab_token(int hex) {
  int c;
  while ((c = getchar()) == ' ' || c == '\\n');
  size_t n = 0, cap = 16;
  char *s = malloc(cap);
  for (;;) {
    int a = hex ? getchar() : c;
    if (a == EOF || a == ' ' || a == '\\n') { if (a == '\\n') ungetc(a, stdin); break; }
    if (n == cap) { s = realloc(s, cap *= 2); if (!s) lab_oom(); }
    s[n++] = (char)(hex ? lab_hexd(a) << 4 | lab_hexd(getchar()) : a);
    if (!hex) c = getchar();
  }
  lab_cell *t = lab__text_of(s, n);
  free(s);
  return t;
}
static lab_cell *lab_word(void) { return lab_token(0); }
static lab_cell *lab_hex(void) { return lab_token(1); }` : ""}
${[...protos, ...io].join("\n")}
int main(void) {
  int i;
  // A stop (L125c2) is that call's answer: "!" and its reason, as an
  // abort's; the cells it held aren't counted.
  jmp_buf at;
  lab_stop_at = &at;
  while (scanf("%d", &i) == 1) {
    if (setjmp(at)) { const char *w = lab_stopped < 0 ? lab_stop_why : lab_stops[lab_stopped % ${SITES}]; printf(" ! x"); for (size_t j = 0; lab_stopped < 0 ? j < lab_stop_n : w[j] != 0; j++) printf("%02x", (unsigned char)w[j]); printf(" ;0\\n"); lab_memo_clear(); ${cells ? "lab_live = 0; " : ""}continue; }
    switch (i) {
${cases.join("\n")}
    }
    lab_memo_clear();
    printf(" ;%lld\\n", (long long)${cells ? "lab_live" : "0"});
  }
  return 0;
}`;
  }
}

// A number as C reads it back exactly: JavaScript's shortest digits are
// enough for strtod too.
function num(v: number): string {
  if (Number.isNaN(v)) return "NAN";
  if (!Number.isFinite(v)) return v > 0 ? "INFINITY" : "(-INFINITY)";
  if (Object.is(v, -0)) return "(-0.0)";
  const s = String(v);
  const lit = /[.e]/.test(s) ? s : `${s}.0`;
  return v < 0 ? `(${lit})` : lit;
}

// Every expression in e.
function walk(e: SExpr): SExpr[] {
  return [e, ...kids(e).flatMap(walk)];
}

// The locals of a function that hold no count of their own (C241): its
// lent inputs, a local let to one or a case's on one, and a part of one
// (a case's field, a record's) read into a local only read or lent on in
// turn, which the input holds as long as the call lasts.
function borrowed(body: SExpr, lentIn: Set<number>, owns: (e: SExpr, j: number) => boolean): Set<number> {
  const out = new Set(lentIn);
  const go = (e: SExpr) => {
    if (e.k === "let") {
      const v = e.value;
      const from = v.k === "local" ? v.i : v.k === "cap" ? 0 : (v.k === "field" || (v.k === "get" && !v.t.mutable)) && v.rec.k === "local" ? v.rec.i : -1;
      if (from >= 0 && out.has(from) && !owns(e.body, e.i)) out.add(e.i);
    } else if (e.k === "case" && e.scrut.k === "local" && out.has(e.scrut.i) && !e.arms.some((a) => !!a && owns(a, e.s))) out.add(e.s);
    kids(e).forEach(go);
  };
  go(body);
  return out;
}
// `let x = call in x` at the end, as the call alone (C242).
function tailLets(e: SExpr): SExpr {
  switch (e.k) {
    case "let":
      if (e.body.k === "local" && e.body.i === e.i && (e.value.k === "call" || e.value.k === "apply") && !e.value.cps) return { ...e.value, tail: true };
      return { ...e, body: tailLets(e.body) };
    case "if": return { ...e, then: tailLets(e.then), else: tailLets(e.else) };
    case "case": return { ...e, arms: e.arms.map((a) => (a ? tailLets(a) : a)) };
    default: return e;
  }
}
function calls(e: SExpr): Extract<SExpr, { k: "call" }>[] {
  return walk(e).filter((x): x is Extract<SExpr, { k: "call" }> => x.k === "call");
}

// A record given to a call and afterwards only read field by field has
// those fields read before the call, so the call is given the record
// itself and not a copy whose counts it shares (C94: machine's `stepped`
// read `m.pc` after `executed(…, m)`, so every list in the machine had two
// holders while an instruction ran, and none was ever changed in place).
// Borrowing in Perceus (Reinking, Xie, de Moura and Leijen, PLDI 2021)
// does this for a parameter; here it is the fields still needed that are
// taken first.
function readFirst(f: SFunc, funcs: SFunc[]): SExpr {
  const occurs = (e: SExpr, x: number): number => (e.k === "local" && e.i === x ? 1 : 0) + kids(e).reduce((n, k) => n + occurs(k, x), 0);
  const fieldReads = (e: SExpr, x: number): number => (e.k === "get" && e.rec.k === "local" && e.rec.i === x ? 1 : 0) + kids(e).reduce((n, k) => n + fieldReads(k, x), 0);
  const given = (e: SExpr, out: Set<number>): Set<number> => {
    if (e.k === "call" || e.k === "apply") for (const a of e.args) if (a.k === "local") out.add(a.i);
    for (const k of kids(e)) given(k, out);
    return out;
  };
  // Records read in e that are bound outside it.
  const recordsRead = (e: SExpr): Set<number> => {
    const bound = new Set<number>();
    for (const v of walk(e)) {
      if (v.k === "let") bound.add(v.i);
      for (const key of ["s", "res", "tmp", "item", "acc", "save"]) { const b = (v as Record<string, unknown>)[key]; if (typeof b === "number") bound.add(b); }
    }
    return new Set(walk(e).flatMap((v) => (v.k === "get" && v.rec.k === "local" && !bound.has(v.rec.i) ? [v.rec.i] : [])));
  };
  const go = (e: SExpr): SExpr => {
    e = mapKids(e, go);
    if (e.k !== "let") return e;
    let body = e.body;
    const lets: { i: number; value: SExpr }[] = [];
    // And a record that the rest only reads field by field while a call
    // here may change what it holds (C370: the hail's `applied` reads
    // `done.stones`, replaces stones in it through a call, and reads
    // `done.touches` at its end, so the stones had two holders and were
    // copied whole at each replace): its fields are read first too, so it
    // is gone before the call.
    const xs = given(e.value, new Set());
    if (walk(e.value).some((v) => v.k === "call" || v.k === "apply")) for (const x of recordsRead(body)) xs.add(x);
    for (const x of xs) {
      const t = f.locals[x];
      if (x === e.i || !isRecord(t) || t.mutable) continue;
      const n = occurs(body, x);
      if (!n || fieldReads(body, x) !== n) continue;
      const taken = new Map<number, number>();
      const swap = (b: SExpr): SExpr => {
        if (b.k === "get" && b.rec.k === "local" && b.rec.i === x) {
          if (!taken.has(b.i)) { const l = f.locals.push(t.fields[b.i].t) - 1; taken.set(b.i, l); lets.push({ i: l, value: b }); }
          return { k: "local", i: taken.get(b.i)! };
        }
        return mapKids(b, swap);
      };
      body = swap(body);
    }
    return lets.reduceRight<SExpr>((inner, l) => ({ k: "let", i: l.i, value: l.value, body: inner }), { ...e, body });
  };
  // At the end of the function, where nothing comes after: a record
  // parameter read field by field while something there changes one of its
  // fields (machine's `stored`: `replace at(m.memory, …)` among the others)
  // has every field read first, so the record is gone and each field has
  // one holder when it is changed. A call there given the whole record
  // before anything else happens is made first.
  const lets = (inner: SExpr, ls: { i: number; value: SExpr }[]) => ls.reduceRight<SExpr>((b, l) => ({ k: "let", i: l.i, value: l.value, body: b }), inner);
  const tail = (e: SExpr): SExpr => {
    switch (e.k) {
      case "let": return { ...e, body: tail(e.body) };
      case "if": return { ...e, then: tail(e.then), else: tail(e.else) };
      case "case": return { ...e, arms: e.arms.map((a) => (a ? tail(a) : a)) };
      case "make": case "call": case "new": case "rt": break;
      default: return e;
    }
    let t: SExpr = e;
    for (let x = 0; x < f.params.length; x++) {
      const rt = f.locals[x];
      if (!isRecord(rt) || rt.mutable || !occurs(t, x)) continue;
      t = narrowed(t, x, rt);
      // Calls given x whole that come first, in the order things happen.
      const first: SExpr[] = [];
      let pure = true;
      const order = (n: SExpr) => {
        if (!pure) return;
        // Only through plain expressions: a call inside a search, a budget
        // or a handler stays where its failure is caught.
        if (!["make", "call", "new", "rt", "op", "get", "local", "num", "int", "text", "bool"].includes(n.k)) { pure = false; return; }
        if (n.k === "call" && n.args.some((a) => a.k === "local" && a.i === x) && n.args.every((a) => a.k === "local" || !kids(a).length)) { first.push(n); return; }
        for (const k of kids(n)) order(k);
        if (n.k === "call" || n.k === "apply" || n.k === "world" || n.k === "fail" || (n.k === "rt" && n.fn !== "derived" && (isPerform(n.fn) || isStack(n.fn) || isPark(n.fn) || isPar(n.fn) || isSplit(n.fn) || n.fn.startsWith("frame.draw:") || (!COL_FN.test(n.fn) && runtime(n.fn).partial)))) pure = false;
      };
      order(t);
      const ls: { i: number; value: SExpr }[] = [];
      for (const c of first) {
        const l = f.locals.push(funcs[(c as Extract<SExpr, { k: "call" }>).fn].result) - 1;
        ls.push({ i: l, value: c });
        const put = (n: SExpr): SExpr => (n === c ? { k: "local", i: l } : mapKids(n, put));
        t = put(t);
      }
      const n = occurs(t, x);
      if (!n || fieldReads(t, x) !== n || !walk(t).some((y) => y.k === "call" || y.k === "rt")) { t = lets(t, ls); continue; }
      const taken = new Map<number, number>();
      const swap = (b: SExpr): SExpr => {
        if (b.k === "get" && b.rec.k === "local" && b.rec.i === x) {
          if (!taken.has(b.i)) { const l = f.locals.push(rt.fields[b.i].t) - 1; taken.set(b.i, l); ls.push({ i: l, value: b }); }
          return { k: "local", i: taken.get(b.i)! };
        }
        return mapKids(b, swap);
      };
      t = lets(swap(t), ls);
    }
    return t;
  };
  // A call here given x whole, to a function that makes a new value of
  // its type from it and reads only some of its fields (pond's `with
  // school(p, replaced in pool(p.school, …), …)`, which reads every field
  // but the school and the patches): given a value of those fields and
  // zeros for the counted rest, so x is only read field by field and the
  // fields the call leaves are taken with one holder (round 13 P2). A
  // zero is nothing to drop.
  // Only where x is then read field by field alone.
  const narrowed = (t: SExpr, x: number, rt: RType): SExpr => {
    let changed = false;
    const put = (n: SExpr): SExpr => {
      const m = mapKids(n, put);
      if (m.k !== "call") return m;
      const g = funcs[m.fn], reads = fieldsRead(funcs);
      if (!walk(g.body).some((y) => y.k === "make" && y.t.key === rt.key)) return m;
      const args = m.args.map((a, k) => {
        const r = reads.get(m.fn)?.[k];
        if (a.k !== "local" || a.i !== x || !r) return a;
        changed = true;
        return { k: "make", t: rt, args: rt.fields.map((fl, i) => (r.has(i) ? { k: "get", rec: a, t: rt, i } : { k: "zero", t: fl.t })) } as SExpr;
      });
      return { ...m, args };
    };
    const out = put(t);
    return changed && occurs(out, x) === fieldReads(out, x) ? out : t;
  };
  return tail(go(f.body));
}

// A field of a record held as a C struct, read into a local before an if
// or a case and used in one of its ways alone, is read there (machine's
// `executed`: every field of the machine read before the match on the
// instruction, for `halt`'s new machine alone, then dropped in every
// other arm, C220). Read where it's used, it has one holder there, and
// a record then no longer needed gives its fields up (c.ts `moved`). A
// field read used nowhere isn't read.
function sunk(e: SExpr): SExpr {
  const uses = (x: SExpr, j: number): boolean => (x.k === "local" && x.i === j) || kids(x).some((k) => uses(k, j));
  const binds = (x: SExpr, j: number): boolean => ((x.k === "let" && x.i === j) || (x.k === "case" && x.s === j)) || kids(x).some((k) => binds(k, j));
  const reads: (SExpr & { k: "let" })[] = [];
  let body = e;
  while (body.k === "let" && body.value.k === "get" && body.value.rec.k === "local" && !body.value.t.mutable) { reads.push(body); body = body.body; }
  if (!reads.length || (body.k !== "if" && body.k !== "case")) return mapKids(e, sunk);
  const ways: (SExpr | null)[] = body.k === "if" ? [body.then, body.else] : [...body.arms];
  const head = body.k === "if" ? body.cond : body.scrut;
  const stay: (SExpr & { k: "let" })[] = [];
  const into = ways.map((): (SExpr & { k: "let" })[] => []);
  for (const r of reads) {
    const rec = (r.value as { rec: { i: number } }).rec.i;
    const at = ways.flatMap((w, j) => (w && uses(w, r.i) ? [j] : []));
    if (uses(head, r.i) || reads.some((o) => o !== r && uses(o.value, r.i)) || (body.k === "case" && body.s === rec)) stay.push(r);
    else if (!at.length) continue;
    else if (at.length === 1 && !binds(ways[at[0]]!, rec)) into[at[0]].push(r);
    else stay.push(r);
  }
  const put = (w: SExpr | null, j: number): SExpr | null => (w ? into[j].reduceRight<SExpr>((b, r) => ({ ...r, body: b }), w) : w);
  const moved: SExpr = body.k === "if" ? { ...body, then: sunk(put(body.then, 0)!), else: sunk(put(body.else, 1)!) } : { ...body, arms: body.arms.map((a, j) => (a ? sunk(put(a, j)!) : a)) };
  return stay.reduceRight<SExpr>((b, r) => ({ ...r, body: b }), moved);
}

// The fields of each function's record inputs that it reads (null: all
// of them, or it isn't a record), following an input given whole to
// another function to what that one reads.
const readsMemo = new WeakMap<SFunc[], Map<number, (Set<number> | null)[]>>();
function fieldsRead(funcs: SFunc[]): Map<number, (Set<number> | null)[]> {
  let out = readsMemo.get(funcs);
  if (out) return out;
  out = new Map(funcs.map((f, i) => [i, f.params.map((t) => (isRecord(t) && !t.mutable ? new Set<number>() : null))]));
  const all = out;
  for (let more = true; more;) {
    more = false;
    funcs.forEach((f, i) => {
      const mine = all.get(i)!;
      mine.forEach((r, x) => {
        if (!r) return;
        let whole = false;
        const add = (j: number) => { if (!r.has(j)) { r.add(j); more = true; } };
        const look = (e: SExpr): void => {
          if (whole) return;
          if (e.k === "get" && e.rec.k === "local" && e.rec.i === x) { add(e.i); return; }
          if (e.k === "call") {
            e.args.forEach((a, k) => {
              if (a.k !== "local" || a.i !== x) { look(a); return; }
              const g = all.get(e.fn)?.[k];
              if (!g) whole = true;
              else g.forEach(add);
            });
            return;
          }
          if (e.k === "local" && e.i === x) { whole = true; return; }
          kids(e).forEach(look);
        };
        look(f.body);
        if (whole) { mine[x] = null; more = true; }
      });
    });
  }
  readsMemo.set(funcs, out);
  return out;
}

