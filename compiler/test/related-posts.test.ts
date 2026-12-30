// The related-posts program (GAPS.md "Related posts") built native, and the
// C by hand it's timed against, both against every pair compared.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir, skip } from "./c-harness.ts";
import { posts, related } from "../gaps/related-posts.ts";

const gaps = join(import.meta.dirname, "../gaps"), cli = join(import.meta.dirname, "../../ters/cli/ters.ts");

test("related-posts: each post with the five that share the most tags, native and in C by hand", { skip }, () => {
  const exe = join(dir, "related-posts"), byHand = join(dir, "related-posts-c"), from = join(dir, "posts.json"), to = join(dir, "related.json");
  execFileSync(process.execPath, [cli, "native", join(gaps, "related-posts"), "-o", exe], { stdio: "ignore" });
  execFileSync("cc", ["-O2", "-o", byHand, join(gaps, "related-posts.ideal.c")]);
  const answer = (program: string) => { execFileSync(program, [from, to]); return readFileSync(to, "utf8"); };
  // 3: fewer than five others, so fewer than five related.
  for (const n of [3, 120]) {
    const ps = posts(n), want = JSON.stringify(related(ps));
    writeFileSync(from, JSON.stringify(ps));
    assert.equal(answer(exe), want);
    assert.equal(answer(byHand), want);
  }
  // Escapes, blanks and fields in another order, which only the Ters one reads.
  const odd = [{ tags: ["a\"b", "ç"], title: "tab\there\\", _id: "1" }, { _id: "2", title: "\u0001 é", tags: ["ç", "a\"b"] }, { _id: "3", title: "", tags: [] }];
  writeFileSync(from, JSON.stringify(odd, null, 2));
  assert.deepEqual(JSON.parse(answer(exe)), related(odd).map((r) => ({ ...r, related: r.related.map(({ _id, title, tags }) => ({ _id, title, tags })) })));
});
