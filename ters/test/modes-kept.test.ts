// T14: a published function's mode, worked out while another published
// one is (steady pow's helpers under pow), is kept as one worked out on
// its own is (E248), and is the same verdict.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIBRARY } from "../src/lang/library.ts";
import { analyzer, keptMode, keptReturned } from "../src/lang/modes.ts";

const steady = (name: string) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === `steady ${name}`)!;

test("a published helper's mode worked out under another is kept, and is its own", () => {
  const pow = steady("pow"), twoTo = steady("two to"), scaled = steady("scaled");
  assert.ok(pow && twoTo && scaled);
  // Kept modes are kept by the names the messages use: these two are
  // fresh, so nothing another test worked out is read.
  const under = { [pow]: "pow under" }, alone = { [pow]: "pow alone" };
  analyzer(LIBRARY.code, under).ofMode(pow, ["out"]);
  // The kept read is timed three times and the best taken: one alone was
  // once slow on a busy runner (226 ms against 1106 ms on main,
  // 2026-12-02), and a pause only ever adds. Reading again reads the same.
  let kept: ReturnType<ReturnType<typeof analyzer>["ofMode"]>[] = [], keptMs = Infinity;
  for (let turn = 0; turn < 3; turn++) {
    const t = performance.now();
    kept = [analyzer(LIBRARY.code, under).ofMode(twoTo, ["out"]), analyzer(LIBRARY.code, under).ofMode(scaled, ["0"])];
    keptMs = Math.min(keptMs, performance.now() - t);
  }
  const t = performance.now();
  const own = [analyzer(LIBRARY.code, alone).ofMode(twoTo, ["out"]), analyzer(LIBRARY.code, alone).ofMode(scaled, ["0"])];
  const ownMs = performance.now() - t;
  assert.deepEqual(kept, own);
  assert.ok(keptMs * 5 < ownMs, `kept ${keptMs.toFixed(0)} ms, worked out ${ownMs.toFixed(0)} ms`);
});

// L227: value ifs in a row are searched once after each, not once per
// arm for the rest: steady's two to has 20, so pow stopped at PATHS
// ("too many paths to follow") even run forward with every input known.
test("a function of value ifs in a row, run forward, ends with one answer", () => {
  const names = { [steady("pow")]: "pow forward" };
  for (const [f, known] of [["two to", ["0"]], ["pow", ["0", "1"]], ["scaled", ["0", "1"]]] as const) {
    const v = analyzer(LIBRARY.code, names).ofMode(steady(f), [...known]);
    // pow has no answer where x ^ y has none (a negative x to a y not
    // whole): its builtin pow may fail (I935).
    assert.deepEqual([f, v.ends, v.answers, v.loops], [f, true, { fail: f === "pow", many: false }, []]);
  }
});

// L215c3: what the checker asks of a published definition given only
// published functions (ofMode, ofReturned) is kept between programs, so a
// later program's check reads it without an analyzer of its own.
test("a published definition's checked mode, given published functions, is read without an analyzer", () => {
  const keep = LIBRARY.code.defs.find((d) => LIBRARY.names[d] === "keep")!;
  const not = "builtin.not";
  assert.ok(keep);
  const names = { [keep]: "keep, kept between programs" };
  const spec = new Map([[1, { k: "builtin" as const, id: not }]]);
  assert.equal(keptMode(LIBRARY.code, names, keep, ["0", "1"], spec), undefined);
  const v = analyzer(LIBRARY.code, names).ofMode(keep, ["0", "1"], spec);
  assert.equal(keptMode(LIBRARY.code, names, keep, ["0", "1"], spec), v);
  assert.equal(keptMode(LIBRARY.code, names, keep, ["1", "0"], spec), v);
  // A function of the program's own isn't published: always asked.
  assert.equal(keptMode(LIBRARY.code, names, keep, ["0", "1"], new Map([[1, { k: "lambda" as const, id: "a lambda" }]])), undefined);
  assert.equal(keptReturned(names, keep, spec), undefined);
});
