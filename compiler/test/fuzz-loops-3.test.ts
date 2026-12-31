// More of fuzz-loops.test.ts's generated loops, in a file of their own for
// its time limit: the shapes of the newest passes mixed in one loop (I2043).
// Seed 13 also has its large functions split small.

import { loops } from "./fuzz-loops-seeds.ts";

loops(import.meta.filename, [[8, "x"], [13, "x"]]);
