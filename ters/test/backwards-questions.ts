// Random questions asked backwards: a small call over lists, sets, maps,
// matrices, texts and times with some inputs left out, and what it gives.
// Each is made from inputs, so one right answer is known, and three
// things hold whatever the search does (askAll):
//  - an answer with nothing left open, run forward, gives the same, and
//    is a value a program could make: a set in order, a map with each key
//    once, a matrix with as many items as its size;
//  - a search that ends has an answer the inputs it was made from fit;
//  - one the checker says ends does, with as many answers as it says.
//
// Prior art: QuickCheck's generators (Claessen and Hughes, 2000) and
// pivoted queries, which make a query from a row it must find (Rigger and
// Su, "Testing database engines via pivoted query synthesis", 2020).
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { LVar, relate, showTerm, toValue, type Term } from "../src/lang/relate.ts";
import { analyzer } from "../src/lang/modes.ts";
import { makeRunner, showValue, type Value } from "../src/lang/run.ts";
import { CONS, MAP_V, NIL, PAIR_V, SET_V } from "../src/lang/std.ts";
import { get } from "../src/model.ts";
import { seeded } from "./helpers.ts";
import { session } from "./text-session.ts";

export type Question = { text: string; inputs: Record<string, string> };

// Question n at a seed, the same whatever is asked before it.
export function question(seed: number, n: number): Question {
  const { int, pick } = seeded(seed * 100_003 + n);
  const inputs: Record<string, string> = {};
  const num = () => String(int(5));
  const many = (k: number, one: () => string) => `[${Array.from({ length: k }, one).join(", ")}]`;
  // An input, made once however often it is used.
  const input = (name: string, made: () => string) => { inputs[name] ??= made(); return name; };
  // A number: one in `k` an input, asked for or given.
  const n1 = (k = 3) => (int(k) === 0 ? input(pick(["x", "x", "y"]), num) : num());
  const nums = (k = int(4)) => many(k, () => n1());
  const known = (k = int(4)) => many(k, num);
  const either = (name: string, made: () => string, written: () => string) => (int(4) === 0 ? input(name, made) : written());
  const list = () => either("l", known, nums);
  const set = () => either("s", () => `as set(${known()})`, () => `as set(${nums()})`);
  const map = () => either("m", () => `as map([${Array.from({ length: int(3) }, (_, i) => `(${i * 2}, ${num()})`).join(", ")}])`,
    () => `as map([${Array.from({ length: int(4) }, (_, i) => `(${int(3) ? i * 2 + int(2) : n1()}, ${n1()})`).join(", ")}])`);
  const matrix = () => { const c = 1 + int(3), rows = (one: (k: number) => string) => `matrix of rows(${many(1 + int(3), () => one(c))})`; return either("mt", () => rows(known), () => rows(nums)); };
  const readList = (l: string) => pick([l, l, `sum(${l})`, `length(${l})`, `reverse(${l})`, `sort(${l})`, `map(${l}, (v) => v * 2 + 1)`, `take(${l}, 2)`, `drop(${l}, 1)`, `keep(${l}, (v) => v > 1)`,
    `contains(${l}, ${num()})`, `item at(${l}, ${n1()}, 0)`, `append(${l}, ${known()})`, `sum(${l}) + ${n1(2)}`, `length(${l}) + ${n1(2)}`, `as set(${l})`]);
  const readSet = (s: string) => pick([s, s, `set size(${s})`, `items of(${s})`, `sum(items of(${s}))`, `has item(${s}, ${n1()})`, `set size(${s}) + ${n1(2)}`, `first(largest item(${s}), else 0)`]);
  const readMap = (m: string) => pick([m, m, `map size(${m})`, `keys of(${m})`, `values of(${m})`, `sum(values of(${m}))`, `has key(${m}, ${n1()})`, `value at(${m}, ${n1()}, 9)`, `first(smallest key(${m}), else 0)`]);
  const readMatrix = (m: string) => pick([m, `matrix rows(${m})`, `matrix entry(${m}, 0, 0)`, `sum(flatten(matrix rows(${m})))`]);
  const day = () => `date of day number(${int(20_000)})`, time = () => `time of seconds(${int(86_400)})`, text = () => `"${num()}"`;
  const each = () => pick(["(v) => [v, v + 1]", "(v) => copies(v, 7)", "(v) => [v]", "(v) => if v > 1 then [v] else []", "(v) => range(v)", `(v) => [v, ${n1(2)}]`, "(v) => []"]);
  // Every number an Int: a function open in its number type can't be called
  // from out here.
  const kinds: (() => string)[] = [
    () => readList(`flatten(${either("ls", () => many(int(4), () => known(int(3))), () => many(int(4), () => nums()))})`),
    () => readList(`flat map(${list()}, ${each()})`),
    () => readList(`copies(${n1(2)}, ${n1(2)})`),
    () => readList(`range from(${n1(2)}, ${n1(2)})`),
    () => readSet(`${pick(["add item", "remove item"])}(${set()}, ${n1(2)})`),
    () => readSet(`${pick(["set difference", "set intersection", "set union"])}(${set()}, ${set()})`),
    () => readMap(`remove key(${map()}, ${n1(2)})`),
    () => readMap(`put(${map()}, ${n1(2)}, ${n1()})`),
    () => readMap(`merge maps(${map()}, ${map()})`),
    () => readMatrix(`transposed(${matrix()})`),
    () => pick([`first(read number(${input("t", text)}), else 0) + length(range(${n1(2)}))`, `length(range(first(read number(${input("t", text)}), else 0)))`]),
    () => pick([`instant at(${input("d", day)}, ${input("tm", time)})`, `seconds since epoch(instant at(${input("d", day)}, ${time()}))`]),
  ];
  for (;;) {
    for (const k of Object.keys(inputs)) delete inputs[k];
    const text = pick(kinds)();
    // Those `pick` made and left out are no inputs of it.
    for (const k of Object.keys(inputs)) if (!new RegExp(`\\b${k}\\b`).test(text)) delete inputs[k];
    if (Object.keys(inputs).length) return { text, inputs: { ...inputs } };
  }
}

// Steps and no time, so every machine asks and answers the same.
export const MOST_STEPS = 3_000;
// Before a search the checker says ends is said not to.
const SURE_STEPS = 100_000;
const MOST_ANSWERS = 12;

// A question asked for some of its inputs: whether its search ended, the
// right answers with nothing left open, and those that say any value will do
// where some would make no set or map (I4003).
export type Asked = { what: string; ended: boolean; solved: string[]; loose: string[] };

// Each question asked for every choice of its inputs, and what breaks a law.
// One that is no program (an empty list whose items' type nothing says) is
// left out. `only`: just these, by what they say.
export function askAll(questions: Question[], most = MOST_STEPS, only?: Set<string>): { asked: Asked[]; wrong: string[] } {
  const { s, fill } = session();
  const fine = questions.map(({ text, inputs }, i) => {
    const names = Object.keys(inputs);
    return [fill(`ask ${i}`, names, text), ...names.map((n) => fill(`${n} ${i}`, [], inputs[n]))].every((t) => !/^refused/.test(t));
  });
  const { code } = s, names = { ...LIBRARY.names, ...s.names }, info = infer(code, names);
  const run = makeRunner(code, info, { print: () => {}, names });
  const def = (name: string) => code.defs.find((d) => names[d] === name)!;
  const one = (f: string, args: Value[] = []) => { const [v] = run.call(run.value(def(f)), ...args); return v; };
  const say = (v: Value) => showValue(v, code, names);
  const asked: Asked[] = [], wrong: string[] = [], modes = analyzer(code, names);
  questions.forEach(({ text, inputs }, i) => {
    if (!fine[i]) return;
    const q = def(`ask ${i}`), ids = get(code, get(code, q, "def").body!, "lambda").params, ns = Object.keys(inputs);
    const given = ns.map((n) => one(`${n} ${i}`)), out = one(`ask ${i}`, given);
    if (out === undefined) return;
    // The inputs as the search holds them, to compare with its answers.
    const all = ns.map((n) => `${n} = ${inputs[n]}`).join(", ");
    const [truth] = relate(code, q, { out, ...Object.fromEntries(ids.map((p, j) => [p, given[j]])) }, { names, info });
    if (!truth) { wrong.push(`${text} = ${say(out)}: no answer with ${all} given`); return; }
    for (let mask = 1; mask < 1 << ns.length; mask++) {
      const left = ns.filter((_, j) => mask >> j & 1);
      const what = `${text} = ${say(out)}${ns.map((n, j) => (mask >> j & 1 ? "" : `, ${n} = ${inputs[n]}`)).join("")}: ${left.join(" and ")}?`;
      if (only && !only.has(what)) continue;
      // What the checker says of it (modes.ts), where it says it ends: a
      // type drops Diverge and Choice by that (I2053).
      const v = modes.ofMode(q, [...ids.flatMap((_, j) => (mask >> j & 1 ? [] : [String(j)])), "out"]);
      const says = v && v.ends && !v.stuck.length && !v.dynamic.length ? v : null, budget = says ? Math.max(most, SURE_STEPS) : most;
      let steps = 0, stopped = false, fits = false;
      const known = Object.fromEntries(ids.flatMap((p, j) => (mask >> j & 1 ? [] : [[p, given[j]]])));
      const answers: string[] = [], a: Asked = { what, ended: false, solved: [], loose: [] };
      for (const r of relate(code, q, { out, ...known }, { names, info, spend: () => !(stopped ||= ++steps >= budget) })) {
        const terms = ids.map((p) => r.values[p]), shown = left.map((n) => showTerm(terms[ns.indexOf(n)], names)).join(" and ");
        answers.push(shown + (r.residual.length ? ` if ${r.residual.join(", ")}` : ""));
        const same = new Map<LVar, string>();
        fits ||= terms.every((t, j) => covers(t, truth.values[ids[j]], same));
        if (!r.residual.length) {
          const values = terms.map(toValue);
          if (values.every((v) => v !== undefined)) {
            const odd = terms.map(misshapen).find((x) => x), again = one(`ask ${i}`, values as Value[]);
            if (odd) wrong.push(`${what} ${shown} is ${odd}`);
            else if (again === undefined || say(again) !== say(out)) wrong.push(`${what} ${shown} gives ${again === undefined ? "nothing" : say(again)}`);
            else a.solved.push(shown);
          } else if ([0n, 3n].some((n) => terms.some((t, j) => misshapen(filled(t, KINDS[ns[j]], n))))) a.loose.push(shown.replace(/_\d+/g, "_"));
        }
        if (answers.length >= MOST_ANSWERS) { stopped = true; break; }
      }
      a.ended = !stopped;
      if (says && steps >= budget) wrong.push(`${what} is said to end, and hadn't in ${budget} steps`);
      if (says && !says.answers.many && new Set(a.solved).size > 1) wrong.push(`${what} is said to have at most one answer, and has ${a.solved.join("; ")}`);
      if (says && !says.answers.fail && !stopped && !answers.length) wrong.push(`${what} is said to have an answer, and has none`);
      if (a.ended && !fits) wrong.push(`${what} ended with ${answers.join("; ") || "no answer"}, but ${all} is one`);
      asked.push(a);
    }
  });
  return { asked, wrong };
}

// What an older search answered and this one doesn't.
export function worse(now: Asked[], then: Asked[]): { what: string; how: string }[] {
  const here = new Map(now.map((a) => [a.what, a]));
  return then.flatMap((t) => {
    const n = here.get(t.what);
    if (!n) return [];
    const lost = t.solved.filter((x) => !n.solved.includes(x)), loose = n.loose.filter((x) => !t.loose.includes(x));
    const how = [...(lost.length ? [`no longer finds ${lost.join("; ")}`] : []), ...(t.ended && !n.ended ? ["no longer ends"] : []), ...(loose.length ? [`now says any value will do in ${loose.join("; ")}`] : [])];
    return how.length ? [{ what: t.what, how: how.join(", and ") }] : [];
  });
}

type Data = Extract<Term, { tag: string; fields: unknown }>;
const isData = (t: Term): t is Data => typeof t === "object" && t !== null && "tag" in t;

// Whether a value is one of those an answer stands for: an unknown is any,
// and the same one the same each time.
function covers(answer: Term, value: Term, same: Map<LVar, string>): boolean {
  if (answer instanceof LVar) {
    const was = same.get(answer), is = showTerm(value);
    same.set(answer, is);
    return was === undefined || was === is;
  }
  if (!isData(answer) || !isData(value)) return showTerm(answer) === showTerm(value);
  return answer.tag === value.tag && answer.fields.every((f, i) => covers(f as Term, value.fields[i] as Term, same));
}

// What no program could make of a value with nothing open in it, or "".
function misshapen(t: Term): string {
  if (!isData(t)) return "";
  const items = (l: Term) => { const xs: Term[] = []; for (; isData(l) && l.tag === CONS; l = l.fields[1] as Term) xs.push(l.fields[0] as Term); return xs; };
  if (t.tag === SET_V || t.tag === MAP_V) {
    // Its items or keys are Ints here.
    const keys = items(t.fields[0] as Term).map((x) => Number(t.tag === MAP_V ? (x as Data).fields[0] : x));
    if (keys.some((k, i) => i > 0 && !(k > keys[i - 1]))) return t.tag === MAP_V ? "a map whose keys are out of order" : "a set out of order";
  }
  if (LIBRARY.names[t.tag] === "matrix" && Number(t.fields[0]) * Number(t.fields[1]) !== items(t.fields[2] as Term).length) return "a matrix whose size isn't its items'";
  return "";
}

// What each input is, and an input with n for every unknown in it.
type Kind = "int" | "text" | "matrix" | "other" | { list: Kind } | { set: Kind } | { map: Kind } | { pair: Kind };
const KINDS: Record<string, Kind> = { x: "int", y: "int", l: { list: "int" }, ls: { list: { list: "int" } }, s: { set: "int" }, m: { map: "int" }, mt: "matrix", t: "text", d: "other", tm: "other" };
function filled(t: Term, kind: Kind, n: bigint): Term {
  if (t instanceof LVar) {
    if (kind === "int") return n;
    if (kind === "text") return String(n);
    if (typeof kind !== "object") return t;
    if ("list" in kind) return { tag: NIL, fields: [] } as Term;
    if ("pair" in kind) return { tag: PAIR_V, fields: [n, n] } as Term;
    return { tag: "set" in kind ? SET_V : MAP_V, fields: [{ tag: NIL, fields: [] }] } as Term;
  }
  if (!isData(t)) return t;
  const f = t.fields as Term[], over = (...ks: Kind[]) => ({ ...t, fields: f.map((x, i) => filled(x, ks[i], n)) }) as Term;
  if (kind === "matrix") return over("int", "int", { list: "int" });
  if (typeof kind !== "object") return t;
  if ("list" in kind) return t.tag === NIL ? t : over(kind.list, kind);
  if ("pair" in kind) return over("int", kind.pair);
  return over({ list: "set" in kind ? kind.set : { pair: kind.map } });
}
