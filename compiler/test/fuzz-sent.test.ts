// Generated programs whose work goes to workers and threads
// (fuzz-sent-programs.ts, I3042). Of the seeds tried, each notices a fault
// planted in something else: 301 a search that takes a later answer and a
// freed cell handed out twice, 313 Arrays that come back from a worker
// apart from where they were.

import { loops } from "./fuzz-loops-seeds.ts";

loops(import.meta.filename, [[301, "w"], [313, "w"]]);
