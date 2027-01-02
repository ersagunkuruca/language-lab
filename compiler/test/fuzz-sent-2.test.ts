// Generated programs of lists cut and joined, and of simulated time
// (fuzz-sent-programs.ts, I3042), in a file of their own for its time
// limit. 202 notices a fault planted in dropping from a list kept as a
// tree, 205 one in joining lists kept as arrays, 201 one in which of many
// actions wakes first.

import { loops } from "./fuzz-loops-seeds.ts";

loops(import.meta.filename, [[202, "l"], [205, "l"], [201, "t"]]);
