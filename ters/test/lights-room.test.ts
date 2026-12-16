// Lights and panes (examples/lights-page), the room rebuilt in perspective
// (Ersagun 12-16): every pixel traced through a room of pillars and
// standing panes, lit by three wandering lamps. Interpreted here: the
// frame is one draw, the lamps move, dragging takes the nearest, a pillar
// shadows a lamp's light, a pane colours it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Session } from "../mcp/session.ts";

const s = new Session(join(import.meta.dirname, "../examples/lights-page"));
const numbers = (e: string) => { const out = s.eval(e); const m = /^= \w+\(([^)]*)\)/m.exec(out); assert.ok(m, `${e}: ${out}`); return m![1].split(",").map(Number); };
const number = (e: string) => Number(/^= (\S+) :/m.exec(s.eval(e))![1]);

test("lights room: checked, and the picture is one draw, every pixel traced", () => {
  assert.match(s.errors(), /^ok/);
  const v = s.view("frame of");
  assert.equal((v.match(/\bpass\(/g) ?? []).length, 1);
  assert.equal((v.match(/\bdraw\(/g) ?? []).length, 1);
  assert.equal(number("length(panes at(0))"), 5);
  assert.equal(number("length(pillars)"), 4);
});

test("lights room: each lamp travels its own slow path, inside the room", () => {
  for (const [n, home] of [[1, "lamp one"], [2, "lamp two"], [3, "lamp three"]] as const) {
    const at = (t: number) => numbers(`lamp place(${home}.at, ${n}.0, ${t}, false)`);
    const [a, b, c] = [at(0), at(600), at(1200)];
    assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > 0.1 && Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]) > 0.1, `lamp ${n}: ${[a, b, c].join(" | ")}`);
    for (const t of [0, 600, 1200, 3000, 7000]) {
      const [x, y, z] = at(t);
      assert.ok(Math.abs(x) <= 1.8 && y >= 0.3 && y <= 2.35 && z >= -0.3 && z <= 3.8, `lamp ${n} at tick ${t}: ${[x, y, z]}`);
    }
  }
});

test("lights room: dragging takes the lamp seen nearest and moves it under the pointer", () => {
  // Lamp two where the room starts, as the canvas shows it (640 × 480).
  const [u, v] = numbers("on canvas(lamp place(lamp two.at, 2.0, 0, false))");
  const down = `touched(start room, ${u * 640}, ${(1 - v) * 480})`;
  assert.equal(number(`(${down}).held`), 2);
  const moved = `moved(${down}, 320.0, 120.0)`;
  const [mu, mv] = numbers(`on canvas((${moved}).two)`);
  assert.ok(Math.abs(mu - 0.5) < 1e-6 && Math.abs(mv - 0.75) < 1e-6, `under the pointer: ${mu}, ${mv}`);
  // Let go, it goes on from where it was left.
  const [lu, lv] = numbers(`on canvas(lamp place((lifted(${moved})).two, 2.0, 0, false))`);
  assert.ok(Math.abs(lu - 0.5) < 1e-6 && Math.abs(lv - 0.75) < 1e-6);
  assert.equal(number(`(lifted(${moved})).held`), 0);
});

test("lights room: a pillar shadows a lamp's light, softly; a pane colours it", () => {
  const up = "vec(0.0, 1.0, 0.0)", white = "colour(1.0, 1.0, 1.0)";
  // The floor behind the pillar at (−0.55, 1.75) from lamp one.
  const lit = (cs: string, p: string) => numbers(`lamp light(lamp one, ${cs}, [], ${p}, ${up}, ${white})`)[0];
  const behind = "vec(−0.2, 0.0, 2.1)";
  assert.ok(lit("pillars", behind) < 0.05 * lit("[]", behind), `${lit("pillars", behind)} behind the pillar, ${lit("[]", behind)} with none`);
  // Going sideways out of the shadow the light comes back over a soft edge, never in a step.
  const across = Array.from({ length: 30 }, (_, i) => i).map((i) => lit("pillars", `vec(${(-0.2 + 0.03 * i).toFixed(2)}, 0.0, ${(2.1 - 0.03 * i).toFixed(2)})`) / lit("[]", `vec(${(-0.2 + 0.03 * i).toFixed(2)}, 0.0, ${(2.1 - 0.03 * i).toFixed(2)})`));
  assert.ok(across[0] < 0.05 && across.at(-1)! > 0.95, across.join(" "));
  for (let i = 1; i < across.length; i++) assert.ok(across[i] - across[i - 1] < 0.5, `a step at ${i}: ${across.join(" ")}`);
  // A red pane (hue 0) standing between a lamp and the floor: the light through it is red.
  const lamp = "lamp(vec(0.0, 1.5, 0.0), colour(1.0, 1.0, 1.0))", red = "[pane(vec(0.0, 0.5, 1.0), 0.36, 0.5, 0.0, 0.0)]";
  const [r, g, b] = numbers(`lamp light(${lamp}, [], ${red}, vec(0.0, 0.0, 2.0), ${up}, ${white})`);
  const [r0, g0] = numbers(`lamp light(${lamp}, [], [], vec(0.0, 0.0, 2.0), ${up}, ${white})`);
  assert.ok(r > 2 * g && r > 2 * b && Math.abs(r0 - g0) < 1e-9, `through the pane ${[r, g, b]}, without ${[r0, g0]}`);
});
