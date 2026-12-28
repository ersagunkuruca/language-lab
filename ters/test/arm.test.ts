// The arm on a rail (examples/arm, L424f, L424j): whatever is dragged, and
// however far, the next scene keeps every rule. Checked here by geometry
// written apart from the program's.
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { makeRunner, type Data, type Value } from "../src/lang/run.ts";
import { FALSE, TRUE } from "../src/lang/std.ts";
import { seeded } from "./helpers.ts";

type Pair = [number, number];
const pair = (xs: Pair): Data => ({ tag: "std.tuple2.tuple", fields: xs });
const bool = (b: boolean): Data => ({ tag: b ? TRUE : FALSE, fields: [] });
// How far a place is from the nearest point of a line from a to b.
const away = ([x, y]: Pair, [a, b]: Pair, [c, d]: Pair) => { const t = Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2))); return Math.hypot(a + t * (c - a) - x, b + t * (d - b) - y); };

test("dragged anywhere, the arm keeps its joints, the rail, the cup and the ball", () => {
  const p = loadProgram(join(import.meta.dirname, "../examples/arm")), info = infer(p.code, p.pres.names, undefined, p.options);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const r = makeRunner(p.code, info, { print: () => {}, names: p.pres.names });
  const fn = (name: string) => (...xs: Value[]) => { for (const v of r.call(r.value(p.named(name)), ...xs) as Iterable<Value>) return v as Data; throw new Error(`${name} gave nothing`); };
  const rules = fn("rules"), pulled = { hand: fn("hand pulled"), ball: fn("ball pulled") }, allowed = fn("nearest allowed"), never: Data = { tag: "never", fields: [] };
  let stopped = 0, pushed = 0, reached = 0;
  for (const [level, held] of [[false, false], [true, false], [false, true], [true, true]]) {
    const { next: random } = seeded(5);
    let now = allowed(rules(bool(level), bool(false), 0), r.value(p.named("first guess")) as Value, never), space = rules(bool(level), bool(held), now.fields[0]);
    const base = now.fields[0];
    for (let drag = 0; drag < 24; drag++) {
      const what = drag % 3 === 2 ? "ball" : "hand", to: Pair = [(random() - 0.5) * 640, random() * 372], before = now;
      for (let frame = 0; frame < 30; frame++) {
        now = allowed(space, pulled[what](now, pair(to)), never);
        const where = `cup level ${level}, base held ${held}, drag ${drag}, frame ${frame}`;
        assert.notEqual(now.tag, "never", `${where}: no scene`);
        const [along, ...rest] = now.fields as number[], bends = rest.slice(0, 4), hand = rest.slice(4, 6) as Pair, ball = rest.slice(6, 8) as Pair;
        const at: Pair[] = [[120 * along, 20]];
        let way = Math.PI / 2;
        bends.forEach((bend, i) => { way += bend; const [x, y] = at[i], long = [90, 80, 70, 40][i]; at.push([x + long * Math.cos(way), y + long * Math.sin(way)]); });
        assert.ok(Math.hypot(at[4][0] - hand[0], at[4][1] - hand[1]) < 1e-7, `${where}: the hand is off the arm`);
        [1.2, 2.2, 2.2, 1.8].forEach((most, i) => assert.ok(Math.abs(bends[i]) <= most, `${where}: joint ${i} bends ${bends[i]}`));
        assert.ok(Math.abs(along) <= 2, `${where}: the base is off the rail`);
        if (held) assert.ok(Math.abs(along - (base as number)) < 1e-9, `${where}: the base moved`);
        if (level) assert.ok(Math.abs(way - Math.PI / 2) < 1e-9, `${where}: the cup tilts`);
        for (let i = 1; i < 5; i++) assert.ok(at[i][1] >= 12 - 1e-7 && Math.abs(at[i][0]) <= 305 + 1e-7 && away(ball, at[i - 1], at[i]) > 30 + 6.5, `${where}: link ${i}`);
        if (bends.some((b, i) => Math.abs(b) > [1.2, 2.2, 2.2, 1.8][i] - 1e-3)) stopped++;
        if (what === "hand" && Math.hypot(ball[0] - (before.fields[7] as number), ball[1] - (before.fields[8] as number)) > 1) pushed++;
        if (what === "hand" && frame === 29 && Math.hypot(hand[0] - to[0], hand[1] - to[1]) < 1) reached++;
      }
    }
  }
  // The rules were met, not kept away from.
  assert.ok(stopped > 200 && pushed > 100 && reached > 20, `${stopped} frames with a joint stopped, ${pushed} pushing the ball, ${reached} drags that got there`);
});
