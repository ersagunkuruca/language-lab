// Writes nfc.json, the tables of Unicode Normalization Form C (C409, src/
// lang/nfc-tables.ts), read off this machine's String.prototype.normalize.
// Run it when Node's Unicode version moves on (test/nfc-tables.test.ts
// says so):
//   node library/nfc.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildNfc } from "../src/lang/nfc-tables.ts";

const t = performance.now();
const saved = buildNfc();
writeFileSync(join(import.meta.dirname, "nfc.json"), JSON.stringify(saved) + "\n");
console.log(`nfc: Unicode ${saved.unicode}, ${saved.decompositions.length} decompositions, ${saved.classes.length} marks, ${saved.pairs.length} pairs, in ${((performance.now() - t) / 1000).toFixed(1)} s`);
