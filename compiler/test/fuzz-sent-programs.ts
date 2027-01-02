// More shapes for fuzz-loops-seeds.ts, of what changed from 27 December to
// 2 January and the loops there never make:
//   l  lists cut and joined again, changed inside, walked, sorted and
//      tallied in a loop, short and long, so that what stores them differs
//      from one program to the next (I3040);
//   w  maps, folds over maps and searches heavy enough for workers or
//      threads, whose answers hold arrays, lists, records, maps and texts,
//      made there and dropped here, one inside another too (I3033, I3034,
//      I3037);
//   t  actions in simulated time: together, race and within, one inside
//      another, tied or not, some stopping, some saying when they wake
//      (I3035, I3036).
// Every item tells which one it is, so a changed order changes the text.
// A case adds `zero(o)`, 0 that the compiler doesn't know, or it would work
// the answer out while compiling.

export type Made = { defs: [string, string[], string][]; cases: string[] };
export const SENT = "lwt";

export function sent(seed: number, kinds: string[]): Made {
  let a = (seed * 104729) >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)], chance = (p: number) => rnd() < p, one = (fs: (() => string)[]) => pick(fs)();
  const defs: Made["defs"] = [], cases: string[] = [];
  const int = (v: string[], d: number): string => d <= 0 || chance(0.25) ? (chance(0.75) ? pick(v) : pick(["0", "1", "2", "5", "13"])) : one([() => `(${int(v, d - 1)} + ${int(v, d - 1)})`, () => `(${int(v, d - 1)} - ${int(v, d - 1)})`, () => `remainder(${int(v, d - 1)} * 31 + ${pick(v)}, ${pick(["7", "101", "1009"])})`, () => `(if ${int(v, d - 1)} ${pick(["<", "="])} ${pick(v)} then ${int(v, d - 1)} else ${int(v, d - 1)})`]);
  defs.push(["zero", ["o"], "remainder(o, 1)"]);
  const has = (k: string) => kinds.includes(k);
  // A list's sum and ends, told in few letters.
  defs.push(["told", ["l"], `if length(l) < 12 then show(l) else show(length(l)) ++ " items, " ++ show(take(l, 4)) ++ show(fold told(l, 7)) ++ show(drop(l, length(l) - 3))`]);
  defs.unshift(["fold told", ["l", "s"], "match l\n nil → s\n cons(x, r) → fold told(r, remainder(s * 31 + x, 1000003))"]);
  if (has("w")) defs.push(["stops at", ["k", "b"], `if remainder(k + b, 37) = 36 then abort("at " ++ show(k)) else 0`], ["short", ["t"], `show(length(t)) ++ ":" ++ show(fold told(byte items(utf8 of(t)), 7)) ++ " " ++ slice(t, 0, 1500)`], ["walk", ["n", "s"], "if n < 1 then s else walk(n - 1, remainder(s * 31 + n, 1009))"]);
  if (has("t")) defs.push(["pause", ["ms"], "await(start timer(ms))"], ["said", ["k", "x"], "{ print(show(k)); x }"], ["in time", ["ms", "f", "k"], "match within(ms, f)\n none → said(k, 0 - 1)\n some(x) → x"]);
  for (let f = 0; f < 5; f++) {
    const kind = pick(kinds), L = "abcde"[f];
    if (kind === "l") {
      const name = `loop ${L}`, used = pick([["take", "drop"], ["take", "drop"], ["walks"], ["walks", "take"], ["take", "drop", "walks"]]);
      const at = () => (chance(0.7) ? pick(["i", "n", "2"]) : int(["i", "n"], 1));
      const list = (v: string[], d: number): string => d <= 0 ? pick(v) : one([
        () => `append(${list(v, d - 1)}, ${list(v, d - 1)})`,
        () => `cons(${int(["i", "n", "t"], 1)}, ${list(v, d - 1)})`,
        () => `append(${list(v, d - 1)}, [${int(["i", "n"], 1)}])`,
        ...(used.includes("take") ? [() => `take(${list(v, d - 1)}, ${at()})`] : []),
        ...(used.includes("drop") ? [() => `drop(${list(v, d - 1)}, ${at()})`, () => { const l = pick(v), k = at(); return `append(take(${l}, ${k}), append([${int(["i", "n"], 1)}], drop(${l}, ${k})))`; }, () => { const l = pick(v), k = at(); return `append(take(${l}, ${k}), drop(${l}, ${k} + 1))`; }] : []),
        ...(used.includes("walks") ? [() => `map(${list(v, d - 1)}, (z) => remainder(z * 3 + ${pick(["i", "n"])}, 997))`, () => `keep(${list(v, d - 1)}, (z) => remainder(z + i, 3) ${pick(["=", ">"])} 0)`, () => `reverse(${list(v, d - 1)})`, () => `sort(${list(v, d - 1)})`, () => `replace at(${list(v, d - 1)}, ${at()}, ${int(["i", "n"], 1)})`] : []),
      ]);
      const vars = ["l", "q"], lines: string[] = [];
      for (let s = 0, m = pick([1, 2, 2, 3]); s < m; s++) { lines.push(`v${s} = ${list(vars, pick([1, 1, 2]))}`); vars.push(`v${s}`); }
      const seen = one([() => `length(${pick(vars)})`, () => `item at(${pick(vars)}, ${at()}, 0 - 1)`, () => `fold told(${pick(vars)}, i)`, () => `sum(${pick(vars)})`]);
      defs.push([name, ["l", "q", "i", "n", "t"], `if n < 1 then told(l) ++ told(q) ++ show(t) else { ${lines.join("; ")}; ${name}(take(${vars.at(-1)}, 3000), ${chance(0.6) ? "q" : `take(${pick(vars)}, 500)`}, ${pick(["i + 1", "i + 1", "remainder(i * 7 + n, 40)"])}, n - 1, remainder(t * 3 + ${seen}, 1000003)) }`]);
      const start = () => pick(["nil", "[4]", "[3, 1, 2]", "map(range(20), (z) => 20 - z)", "map(range(700), (z) => remainder(z * 37, 101))"]);
      for (let c = 0; c < 4; c++) cases.push(`{ x = ${start()}; ${name}(x, ${chance(0.3) ? "x" : start()}, ${pick(["0", "1", "5", "19"])}, ${pick(["0", "1", "4", "9", "30"])} + zero(o), 1) ++ told(x) }`);
    } else if (kind === "w") {
      // What an item makes: kinds of value, each told from its insides.
      const v = ["k", "h"], ints = () => one([() => `map(range(${pick(["3", "remainder(k, 5)", "20", "0"])}), (z) => ${int(["z", "k", "h"], 1)})`, () => `[k, h]`, () => `take(map(range(40), (z) => z * k), remainder(k, 30))`]);
      const made = (d: number): [string, (x: string) => string] => pick<() => [string, (x: string) => string]>([
        () => [int(v, 2), (x) => `show(${x})`],
        () => [ints(), (x) => `told(${x})`],
        () => [`array of(${ints()})`, (x) => `told(items of array(${x}))`],
        () => [`array of(map(range(${pick(["2", "9"])}), (z) => divided or(as float64(z + k), 3.0, 0.0)))`, (x) => `show(${x})`],
        () => [`show(${int(v, 1)}) ++ "é" ++ show(k)`, (x) => x],
        () => (d ? (() => { const [e, t] = made(d - 1), [g, u] = made(d - 1); return [`(${e}, ${g})`, (x: string) => `{ p = ${x}; ${t("first(p)")} }`.replace("first(p)", "p.first").replace(" }", ` ++ ${u("p.second")} }`)] as [string, (x: string) => string]; })() : [`k`, (x: string) => `show(${x})`]),
        () => [`(if remainder(k, 3) = 0 then none else some(${ints()}))`, (x) => `show(${x})`],
        () => [`as map(map(range(remainder(k, 6)), (z) => (z * k, show(z))))`, (x) => `show(${x})`],
        () => (d ? (() => { const [e, t] = made(0); return [`map(range(${pick(["2", "4"])}), (k) => ${e})`, (x: string) => `joined(map(${x}, (y) => ${t("y")}), ";")`] as [string, (x: string) => string]; })() : [ints(), (x: string) => `told(${x})`]),
      ])();
      const [e, t] = made(1), steps = pick(["20", "300", "300", "2000"]), item = `item ${L}`, all = `all ${L}`;
      defs.push([item, ["k"], `{ h = walk(${steps} + remainder(k, 50), k); ${e} }`]);
      const stop = chance(0.2);
      // The first half slow and the rest quick, with an answer in each part:
      // a later one is found first and an earlier one must still win.
      const late = pick(["40", "90"]), slow = () => `walk(if k * 2 < n then 3000 else 5, k) < 2000 and remainder(k, 37) > 33 and k > ${late}`;
      const uneven = () => ` ++ show(first where(range(n), (k) => ${slow()})) ++ show(any pass(range(n), (k) => ${slow()})) ++ show(attempt(() => all pass(range(n), (k) => if ${slow()} then abort(show(k)) else k < n)))`;
      const drops = `if r < 1 then show(s) else rounds ${L}(r - 1, n, b + 1, fold told(byte items(utf8 of(joined(map(map(range(n), (k) => ${item}(k + b)), (x) => ${t("x")}), " "))), s))`;
      const body = one([
        () => `joined(map(map(range(n), (k) => ${item}(k + b)), (x) => ${t("x")}), " ")`,
        // Made, told and dropped again and again: cells made on one thread
        // and freed on another, for the next round to take.
        () => `rounds ${L}(6, n, b, 7)`,
        () => `{ xs = map(range(n), (k) => ${item}(k + b)); ys = map(range(n), (k) => ${item}(k * 2)); joined(map(append(take(xs, 5), append(drop(ys, n - 3), xs)), (x) => ${t("x")}), " ") }`,
        () => `{ xs = array of(map(range(n), (k) => ${item}(k + b))); joined(map(items of array(xs), (x) => ${t("x")}), " ") }`,
        () => `show(first where(map(range(n), (k) => k + b), (k) => ${t(`${item}(k)`).includes("{") ? `walk(${steps}, k) = remainder(b * 5, 9)` : `length(${t(`${item}(k)`)}) > ${pick(["3", "9", "30"])} and walk(${steps}, k) > 500`})) ++ show(any pass(range(n), (k) => walk(${steps}, k + b) = 77)) ++ show(attempt(() => all pass(range(n), (k) => walk(${steps}, k) ${stop ? "+ stops at(k, b) " : ""}< 1000)))${uneven()}`,
        () => `joined(map(range(3), (j) => joined(map(map(range(quotient(n, 3) + 1), (k) => ${item}(k * 3 + j + b)), (x) => ${t("x")}), ",")), "|")`,
      ]);
      if (body.startsWith("rounds")) defs.push([`rounds ${L}`, ["r", "n", "b", "s"], drops]);
      defs.push([all, ["n", "b"], body]);
      // Light items, many: enough cells freed for lists of them to change hands.
      for (const n of [0, 1, 40, pick([200, 700]), ...(steps === "20" ? [4000] : [])]) cases.push(`short(${all}(${n} + zero(o), ${pick(["0", "3", "11"])}))`);
    } else {
      const name = `timed ${L}`; let id = 0;
      const ms = () => pick(["1.0", "1.0", "2.0", "3.0", "as float64(remainder(k, 4))", "as float64(n - k)"]);
      const act = (d: number): string => {
        const me = ++id, tell = `${me * 100} + k`;
        if (d <= 0) return one([() => `{ pause(${ms()}); said(${tell}, ${int(["k", "n"], 1)}) }`, () => `{ pause(${ms()}); print("m${me}"); pause(${ms()}); said(${tell}, k) }`, () => `said(${tell}, k)`, () => `{ t = start timer(${ms()}); u = start timer(${ms()}); await(any of([t, u])); said(${tell}, n) }`]);
        const many = () => chance(0.5) ? `[${Array.from({ length: pick([1, 2, 3]) }, () => `() => ${act(d - 1)}`).join(", ")}]` : `map(range(${pick(["3", "n", "17"])}), (k) => () => ${act(d - 1)})`;
        return one([() => `sum(together(${many()}))`, () => `race(${many()})`, () => `in time(${ms()}, () => ${act(d - 1)}, ${tell})`, () => `{ pause(${ms()}); ${act(d - 1)} }`, () => `{ x = ${act(d - 1)}; y = ${act(d - 1)}; said(${tell}, x + y) }`]);
      };
      defs.push([name, ["k", "n"], act(2)]);
      for (let c = 0; c < 4; c++) cases.push(`show(simulated(${pick(["1", "2", "3", "9"])}, () => ${name}(zero(o) + ${pick(["0", "1", "5"])}, ${pick(["1", "4", "18"])})))`);
    }
  }
  return { defs, cases };
}
