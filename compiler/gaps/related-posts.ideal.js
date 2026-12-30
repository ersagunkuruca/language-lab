// The related-posts program by hand: plain JavaScript, one thread. The same
// algorithm as related-posts.ideal.c and the Ters program (jinyus/related_post_gen):
// the places by tag, a count for each post by those lists, the best five.
// Run: node related-posts.ideal.js posts.json related.json
import { readFileSync, writeFileSync } from "node:fs";

const [from = "posts.json", to = "related.json"] = process.argv.slice(2);
const now = () => performance.now();
const t0 = now();
const posts = JSON.parse(readFileSync(from, "utf8"));
const t1 = now();
const n = posts.length, byTag = new Map();
for (let i = 0; i < n; i++) for (const t of posts[i].tags) { const at = byTag.get(t); if (at) at.push(i); else byTag.set(t, [i]); }
const count = new Int32Array(n), best = new Int32Array(5), shared = new Int32Array(5);
const out = posts.map((p, i) => {
  count.fill(0);
  for (const t of p.tags) { const at = byTag.get(t); for (let k = 0; k < at.length; k++) count[at[k]]++; }
  count[i] = 0;
  shared.fill(0);
  let m = 0;
  for (let j = 0; j < n; j++) {
    const c = count[j];
    if (c > shared[4]) {
      let k = 4;
      while (k > 0 && shared[k - 1] < c) { shared[k] = shared[k - 1]; best[k] = best[k - 1]; k--; }
      shared[k] = c; best[k] = j;
      if (m < 5) m++;
    }
  }
  return { _id: p._id, tags: p.tags, related: Array.from({ length: m }, (_, k) => posts[best[k]]) };
});
const t2 = now();
writeFileSync(to, JSON.stringify(out));
if (process.env.STAGES) console.error(`read ${(t1 - t0).toFixed(1)} ms, related ${(t2 - t1).toFixed(1)} ms, write ${(now() - t2).toFixed(1)} ms`);
