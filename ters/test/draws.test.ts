// The editor draws every example program (TESTING.md, T9): the first,
// third, … program of draws-programs.ts, and the programs saved by an older
// editor. draws-2.test.ts draws the others.

import { drawHalf, drawSaved } from "./draws-programs.ts";

drawHalf(0);
drawSaved();
