// for some against trying every value (L442): random conditions over small
// ranges (some-random.ts), some with a for some inside. Its yes and no must
// be the truth; unknown is allowed anywhere. SEED=n asks another set, and
// ROUNDS=n that many sets of 20.
//
// Prior art: QuickCheck's generators (Claessen and Hughes, 2000), and
// testing solvers on formulas made with a known answer, as STORM
// (Mansur et al., 2020) and YinYang (Winterer, Zhang and Su, 2020) do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { seeded } from "./helpers.ts";
import { asked, solverSays, truth } from "./some-random.ts";

const SEED = Number(process.env.SEED ?? 1), ROUNDS = Number(process.env.ROUNDS ?? 4);
for (const products of [false, true]) test(`for some says yes and no only where trying every value does (${products ? "with products" : "linear"}, seed ${SEED})`, () => {
  const wrong: string[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const r = seeded(SEED * 1000 + round).next, qs = Array.from({ length: 20 }, () => asked(r, products));
    solverSays(qs.map((q) => q.text)).forEach((said, i) => {
      const t = truth(qs[i]);
      if (t.yes ? said === "no" : t.sure && said === "yes") wrong.push(`said ${said}, true at ${t.at ?? "nothing"}: ${qs[i].text}`);
    });
  }
  assert.deepEqual(wrong, []);
});
