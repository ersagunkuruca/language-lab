// Waiting for several things at once (BACKLOG L71b, ANSWERED-LATER.md
// "Typing await and together"): std's Await, Ticket and Branch, and the
// prelude's ticket id, any of and together. The world here is a handler
// written in the language, as L55's are: it answers a timer ticket with its
// value and says which of several is ready first by the least time. The
// tests after them use the real world's answers (L71c), on a fake clock.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { runMain } from "../src/lang/run.ts";
import { AWAIT_OP, START_TIMER_OP, CONS, INT_OPS, NIL, NOW_OP, S, SHOW_ANY, TICKET_V, WAIT_OP } from "../src/lang/std.ts";
import { showType } from "../src/lang/types.ts";
import { worldTimers } from "../src/lang/timers.ts";
import { compiledMain } from "../../compiler/src/core-js.ts";


const lib = (name: string) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name)!;

function program(actions: (k: Lang) => Id[]) {
  const k = new Lang(LIBRARY.code);
  const timer = (ms: number, v: Id) => k.call(AWAIT_OP, k.call(TICKET_V.timer, k.lit(ms), v));
  // The position of the soonest timer: (tickets, at, best, best time).
  const soonest = k.def("soonest");
  k.define(soonest, k.fn(["tickets", "at", "best", "best time"], (ts, at, best, bestT) => k.match(ts, [
    { variant: NIL, names: [], body: () => best },
    { variant: CONS, names: ["ticket", "others"], body: ([t, others]) => {
      const next = (b: Id, bt: Id) => k.call(soonest, others, k.call(INT_OPS.add, at, k.int(1)), b, bt);
      return k.match(t, [
        { variant: TICKET_V.timer, names: ["milliseconds", "value"], body: ([ms]) => k.if(k.call(S.less, ms, bestT), next(at, ms), next(best, bestT)) },
        { variant: TICKET_V.ticket, names: ["number"], body: () => next(best, bestT) },
        { variant: TICKET_V.firstReady, names: ["tickets", "which"], body: () => next(best, bestT) },
        { variant: TICKET_V.at, names: ["time", "value"], body: ([ms]) => k.if(k.call(S.less, ms, bestT), next(at, ms), next(best, bestT)) },
      ]);
    } },
  ])));
  const world = k.def("fake world");
  k.define(world, k.fn(["action"], (a) => k.handle(k.call(a), [
    { variant: AWAIT_OP, names: ["ticket", "rest"], body: ([t, rest]) => k.match(t, [
      { variant: TICKET_V.timer, names: ["milliseconds", "value"], body: ([ms, v]) => k.seq(k.call(S.print, k.text(k.lit("at "), k.call(S.show, ms))), k.call(rest, v)) },
      { variant: TICKET_V.firstReady, names: ["tickets", "which"], body: ([ts, which]) => k.call(rest, k.call(which, k.call(soonest, ts, k.int(0), k.int(0), k.lit(1e300)))) },
      // A world ticket: not this world's; nothing more runs.
      { variant: TICKET_V.ticket, names: ["number"], body: () => NIL },
      { variant: TICKET_V.at, names: ["time", "value"], body: ([ms, v]) => k.seq(k.call(S.print, k.text(k.lit("at "), k.call(S.show, ms))), k.call(rest, v)) },
    ]) },
    // A timer started here is ready at its milliseconds: this world's
    // clock doesn't move. together starts a branch's timer when it parks
    // it (I509), so it counts once.
    { variant: START_TIMER_OP, names: ["milliseconds"], body: ([ms]) => k.call(TICKET_V.at, ms, k.unitValue) },
  ])));
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(world, k.thunk(() => k.call(lib("together"), k.list(...actions(k).map((body) => k.thunk(() => body))))))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  const printed: string[] = [];
  return { code, names, info, timer, k, run: () => { runMain(code, info, main, { print: (s) => printed.push(s), names }); return printed; } };
}

test("together: each action runs until it awaits, and the ticket ready first goes on; the values in the actions' order", () => {
  let timer!: (ms: number, v: Id) => Id;
  const p = program((k) => {
    timer = (ms, v) => k.call(AWAIT_OP, k.call(TICKET_V.timer, k.lit(ms), v));
    return [
      // await at Text and at Float64 in one action: await's a is its own (L71a).
      k.let("x", timer(30, k.lit("a")), (x) => k.text(x, k.call(S.show, timer(50, k.lit(2))))),
      timer(40, k.lit("b")),
    ];
  });
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  assert.deepEqual(p.run(), ["at 30", "at 40", "at 50", '["a2", "b"]']);
});

test("an action that never awaits is done at once, and together of none is []", () => {
  const p = program((k) => [k.lit("now"), k.call(AWAIT_OP, k.call(TICKET_V.timer, k.lit(5), k.lit("later")))]);
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  assert.deepEqual(p.run(), ["at 5", '["now", "later"]']);
  const none = program(() => []);
  assert.deepEqual(none.info.errors.map((e) => e.message), []);
  assert.deepEqual(none.run(), ["[]"]);
});

test("the types: one await for every ticket type, any of a Ticket Int, together's actions may do more than wait (L149)", () => {
  const code = base(LIBRARY.code), names = baseNames(LIBRARY.names), info = infer(code, names);
  const type = (n: string) => showType(info.typeOf.get(lib(n))!, names);
  assert.equal(type("ticket id"), "(Ticket a) -> Ticket Unit");
  assert.equal(type("any of"), "(List (Ticket Unit)) -> Ticket Int");
  assert.equal(type("together"), "(List (() -[Diverge, Await, e]-> a)) -[Diverge, Await, e]-> List a");
});

// The world answers await (L71c): a fake clock that only moves when waited on.
function worldProgram(body: (k: Lang) => Id) {
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, body(k)))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  let clock = 1000;
  const printed: string[] = [], waits: number[] = [];
  const world = { now: () => clock, wait: (ms: number) => { waits.push(ms); clock += ms; } };
  // Compiled (C40), from the core IR: main's waits answered by the same
  // kind of world. Throws, saying why, where main isn't compiled yet.
  const compiled = async () => {
    let at = 1000;
    const out: string[] = [], waited: number[] = [];
    compiledMain(code, info, names, { print: (s: string) => out.push(s), world: { now: () => at, wait: (ms: number) => { waited.push(ms); at += ms; } } } as never);
    return { printed: out, waits: waited, clock: at };
  };
  return { info, compiled, run: () => { runMain(code, info, main, { print: (s) => printed.push(s), names, world } as Parameters<typeof runMain>[3]); return { printed, waits, clock }; } };
}
const slow = (k: Lang, ms: number, v: string) => k.thunk(() => k.let("t", k.call(START_TIMER_OP, k.lit(ms)), (t) => k.seq(k.call(AWAIT_OP, t), k.lit(v))));

test("the world: together waits on its clock until the last ticket, and gives the values in order", () => {
  const p = worldProgram((k) => k.call(lib("together"), k.list(slow(k, 50, "slow"), slow(k, 20, "fast"))));
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  assert.deepEqual(p.run(), { printed: ['["slow", "fast"]'], waits: [20, 30], clock: 1050 });
});

test("the world: race gives the first to finish, and within gives none when its timer is first", () => {
  const race = worldProgram((k) => k.call(lib("race"), k.list(slow(k, 50, "slow"), slow(k, 20, "fast"))));
  assert.deepEqual(race.info.errors.map((e) => e.message), []);
  assert.deepEqual(race.run(), { printed: ['"fast"'], waits: [20], clock: 1020 });
  const late = worldProgram((k) => k.call(lib("within"), k.lit(10), slow(k, 50, "slow")));
  assert.deepEqual(late.info.errors.map((e) => e.message), []);
  assert.deepEqual(late.run(), { printed: ["none"], waits: [10], clock: 1010 });
  const soon = worldProgram((k) => k.call(lib("within"), k.lit(100), slow(k, 20, "fast")));
  assert.deepEqual(soon.run(), { printed: ['some("fast")'], waits: [20], clock: 1020 });
});

test("the types of race and within", () => {
  const code = base(LIBRARY.code), names = baseNames(LIBRARY.names), info = infer(code, names);
  const type = (n: string) => showType(info.typeOf.get(lib(n))!, names);
  assert.equal(type("race"), "(List (() -[Diverge, Await, e]-> a)) -[Diverge, Await, e]-> a");
  assert.equal(type("within"), "(Float64, () -[Diverge, Await, e]-> a) -[Diverge, Await, e]-> Optional a");
});

test("compiled, main's waits are the world's: together, race and within as the evaluator gives them (C40)", async () => {
  const cases = [
    worldProgram((k) => k.call(lib("together"), k.list(slow(k, 50, "slow"), slow(k, 20, "fast")))),
    worldProgram((k) => k.call(lib("race"), k.list(slow(k, 50, "slow"), slow(k, 20, "fast")))),
    worldProgram((k) => k.call(lib("within"), k.lit(10), slow(k, 50, "slow"))),
    worldProgram((k) => k.call(lib("within"), k.lit(100), slow(k, 20, "fast"))),
  ];
  // Compiled through the core IR (C180): start branch, a handler of
  // Await with a case for the normal finish.
  for (const p of cases) assert.deepEqual(await p.compiled(), p.run());
});

// A handler whose case answered at once waits itself (C78): Wait's `wait`
// answered by an await of a timer, Time's `now` by one of 0, around an
// action given as a function, as `simulated` will have them (L138).
test("compiled, a case answered at once that awaits: wait and now answered by timers, as the evaluator gives them (C78)", async () => {
  const p = worldProgram((k) => {
    const clocked = k.def("clocked");
    k.define(clocked, k.fn(["action"], (a) => k.handle(
      k.handle(k.call(a), [
        { variant: WAIT_OP, names: ["milliseconds"], body: ([ms]) => k.call(AWAIT_OP, k.call(TICKET_V.timer, ms, k.unitValue)) },
      ]),
      [{ variant: NOW_OP, names: [], body: () => k.call(AWAIT_OP, k.call(TICKET_V.timer, k.lit(0), k.lit(7))) }],
    )));
    return k.call(clocked, k.thunk(() => k.seq(
      k.call(WAIT_OP, k.lit(20)),
      k.call(AWAIT_OP, k.call(START_TIMER_OP, k.lit(5))),
      k.call(WAIT_OP, k.lit(30)),
      k.text(k.call(S.show, k.call(NOW_OP)), k.lit(" done")))));
  });
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  const evaluated = p.run();
  assert.deepEqual(evaluated, { printed: ['"7 done"'], waits: [20, 5, 30], clock: 1055 });
  // Compiled through the core IR (C180): Wait and Time handled by the
  // program, their cases awaiting.
  assert.deepEqual(await p.compiled(), evaluated);
});

// C40: the same, each handler with a case for the normal finish (L57),
// which runs on the action's value once it has finished waiting, outside
// its handler: the inner one's own wait is the world's, after the two its
// handler awaited.
test("compiled, a handler that waits with a case for the normal finish, as the evaluator gives it (C40)", async () => {
  const p = worldProgram((k) => {
    const clocked = k.def("clocked");
    k.define(clocked, k.fn(["action"], (a) => k.handle(
      k.handle(k.call(a), [
        { variant: WAIT_OP, names: ["milliseconds"], body: ([ms]) => k.call(AWAIT_OP, k.call(TICKET_V.timer, ms, k.unitValue)) },
      ], ["v", (v) => k.seq(k.call(WAIT_OP, k.lit(5)), k.text(v, k.lit(", waited")))]),
      [{ variant: NOW_OP, names: [], body: () => k.call(AWAIT_OP, k.call(TICKET_V.timer, k.lit(0), k.lit(7))) }],
      ["v", (v) => k.text(v, k.lit(", clocked"))],
    )));
    return k.call(clocked, k.thunk(() => k.seq(
      k.call(WAIT_OP, k.lit(20)),
      k.call(WAIT_OP, k.lit(30)),
      k.text(k.call(S.show, k.call(NOW_OP)), k.lit(" done")))));
  });
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  const evaluated = p.run();
  assert.deepEqual(evaluated, { printed: ['"7 done, waited, clocked"'], waits: [20, 30, 5], clock: 1055 });
  // Compiled through the core IR (C180).
  assert.deepEqual(await p.compiled(), evaluated);
});

// L141 (REVIEW-2026-11-01b §6): an any of inside an any of is ready when
// its own first ticket is, in the world (evaluated and compiled) as under
// simulated. The outer which is given the outer position.
test("an any of inside an any of: the world and simulated agree", async () => {
  const nested = (k: Lang) => {
    const t = (ms: number) => k.call(TICKET_V.timer, k.lit(ms), k.unitValue);
    const inner = k.call(TICKET_V.firstReady, k.list(t(30), t(40)), k.fn(["i"], () => k.unitValue));
    return k.call(AWAIT_OP, k.call(TICKET_V.firstReady, k.list(t(50), inner), k.fn(["i"], (i) => i)));
  };
  const world = worldProgram(nested);
  assert.deepEqual(world.info.errors.map((e) => e.message), []);
  const want = { printed: ["1"], waits: [30], clock: 1030 };
  assert.deepEqual(world.run(), want);
  assert.deepEqual(await world.compiled(), want);
  const simulated = worldProgram((k) => k.call(lib("simulated"), k.lit(1), k.thunk(() => nested(k))));
  assert.deepEqual(simulated.run(), { printed: ["1"], waits: [], clock: 1000 });
});

// C79: the evaluator and main compiled answer Await with the same timers
// (timers.ts), each run its own, so a ticket kept from an earlier run (the
// editor's worker runs many in one realm) isn't from this world.
test("each run has its own timers, and compiled runs one after another agree with the evaluator (C79)", async () => {
  const abort = (m: string): never => { throw new Error(m); };
  const one = worldTimers(abort), two = worldTimers(abort);
  const ticket = one.start(1000, 5);
  assert.deepEqual(one.when(ticket, 1000), { at: 1005 });
  assert.deepEqual(two.start(1000, 7), ticket, "numbered from 0 in each run");
  assert.deepEqual(two.when(ticket, 1000), { at: 1007 });
  assert.throws(() => worldTimers(abort).when(ticket, 1000), /no ticket 0 from this world/);
  const p = worldProgram((k) => k.call(lib("race"), k.list(slow(k, 50, "slow"), slow(k, 20, "fast"))));
  const first = await p.compiled(), second = await p.compiled();
  assert.deepEqual(first, second);
  assert.deepEqual(first, p.run());
  assert.deepEqual(first.printed, ['"fast"']);
});
