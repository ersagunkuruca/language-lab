// A worker kept for the next ask is ended once nothing has been asked of it
// for a while, and made anew after many asks (editor/runViews.ts keptWorker,
// I4075).
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { keptWorker } from "../../editor/runViews.ts";

test("a worker rests, then ends; an ask in between keeps it", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const ended: number[] = [];
  let made = 0;
  const k = keptWorker(() => { const n = ++made; return { terminate: () => ended.push(n) } as unknown as Worker; }, 1000, 3);
  const a = k.take();
  // At work: no time ends it.
  mock.timers.tick(5000);
  assert.deepEqual(ended, []);
  k.rest();
  mock.timers.tick(900);
  assert.equal(k.take(), a);
  mock.timers.tick(5000);
  assert.deepEqual(ended, []);
  k.rest();
  mock.timers.tick(1000);
  assert.deepEqual(ended, [1]);
  // A new one for the next ask, and another after three.
  const b = k.take();
  assert.notEqual(b, a);
  k.take(); k.take();
  assert.equal(made, 2);
  assert.notEqual(k.take(), b);
  assert.deepEqual(ended, [1, 2]);
  k.end();
  k.rest();
  mock.timers.tick(5000);
  assert.deepEqual(ended, [1, 2, 3]);
  mock.timers.reset();
});
