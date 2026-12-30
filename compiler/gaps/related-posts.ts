// related-posts (GAPS.md "Related posts"): the posts of a JSON file, each
// with the five that share the most tags with it. The input is ours and the
// same on every run: posts shaped like the ones the benchmark's own
// generator makes, 2 to 8 of 28 tags each. Used by bench-related-posts.ts
// and test/related-posts.test.ts.

const tags = "art books cooking cycling databases design drawing economics film gardening geology history hiking juggling language law maps music networks ocean painting physics poetry printing radio sailing theatre weather".split(" ");
const words = "a the of on for old new small quiet green second winter river paper window letter garden stone table bridge morning clock lamp road harbour field story market music engine".split(" ");
const letters = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export interface Post { _id: string; title: string; tags: string[] }
export function posts(n: number): Post[] {
  let seed = 42;
  const upTo = (k: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * k); };
  const some = (k: number, make: () => string) => Array.from({ length: k }, make);
  return Array.from({ length: n }, () => {
    const id = some(21, () => letters[upTo(letters.length)]).join("");
    const title = some(3 + upTo(5), () => words[upTo(words.length)]).join(" ");
    const mine: string[] = [], many = 2 + upTo(7);
    while (mine.length < many) { const t = tags[upTo(tags.length)]; if (!mine.includes(t)) mine.push(t); }
    return { _id: id, title: title[0].toUpperCase() + title.slice(1) + ".", tags: mine };
  });
}

// The answer by the plainest way there is: every pair compared.
export function related(ps: Post[]) {
  return ps.map((p, i) => ({
    _id: p._id, tags: p.tags,
    related: ps.map((q, j) => ({ q, j, shared: q.tags.filter((t) => p.tags.includes(t)).length }))
      .filter((m) => m.shared > 0 && m.j !== i).sort((a, b) => b.shared - a.shared || a.j - b.j).slice(0, 5).map((m) => m.q),
  }));
}
