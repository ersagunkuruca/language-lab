// distances (GAPS.md round 28), written by hand in JavaScript: the sum of the
// Levenshtein distance of every pair of lines, two rows of the table at a
// time (Wagner and Fischer, 1974), the rows Int32Arrays made once, the
// texts arrays of their UTF-16 code units (the same as characters for the
// texts the round uses), the cells to the left and above-left in locals.
// What a JavaScript programmer would write; distances.ideal.c has the faster
// ways.
//
// distances(args, world) runs as `main` does: world.readFile, world.print.

export function distance(a, b, prev, cur) {
  if (a.length > b.length) { const t = a; a = b; b = t; }
  const m = a.length, n = b.length;
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    const c = b[i - 1];
    let left = i, diag = prev[0];
    cur[0] = i;
    for (let j = 1; j <= m; j++) {
      const up = prev[j];
      let x = (a[j - 1] === c ? diag : diag + 1);
      if (up + 1 < x) x = up + 1;
      if (left + 1 < x) x = left + 1;
      cur[j] = left = x;
      diag = up;
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[m];
}

// A text's UTF-16 code units, as numbers.
const codes = (t) => { const c = new Uint16Array(t.length); for (let k = 0; k < t.length; k++) c[k] = t.charCodeAt(k); return c; };

export const credits = "credits: edit distance after Levenshtein (1965), worked out a row at a time after Wagner and Fischer (1974); the benchmark after bddicken/languages and a chart by leostera (2026)";

export function distances(args, world) {
  if (args.length !== 1) { world.print("usage: distances <file>"); return 2; }
  const texts = world.readFile(args[0]).split("\n").filter((l) => l !== "").map(codes);
  let longest = 0;
  for (const t of texts) if (t.length > longest) longest = t.length;
  const prev = new Int32Array(longest + 1), cur = new Int32Array(longest + 1);
  let sum = 0, pairs = 0;
  for (let i = 0; i < texts.length; i++)
    for (let j = i + 1; j < texts.length; j++) { sum += distance(texts[i], texts[j], prev, cur); pairs++; }
  world.print(`texts: ${texts.length}, pairs: ${pairs}, total distance: ${sum}`);
  world.print(credits);
  return 0;
}
