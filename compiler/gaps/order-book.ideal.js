// order-book.ideal.c in JavaScript, with the same arrays (GAPS.md "Order
// book"). Run: node order-book.ideal.js [messages, 200000]
const n = Number(process.argv[2] ?? 200000), M = 2147483647, PRICES = 1 << 18, big = n + 2;
const id = new Int32Array(big), price = new Int32Array(big), qty = new Int32Array(big), before = new Int32Array(big), after = new Int32Array(big), side = new Uint8Array(big), where = new Int32Array(big);
const first = [new Int32Array(PRICES), new Int32Array(PRICES)], last = [new Int32Array(PRICES), new Int32Array(PRICES)], bests = [-1, PRICES];
let used = 1, spare = 0, reports = 0, sum = 0;
const said = (k, s, num, i, p, q, t) => { reports++; sum = (sum * 31 + k + 7 * s + 11 * i + 13 * p + 17 * q + 19 * t + 23 * num) % M; };
const next = (r) => r * 48271 % M;
function drop(o) {
  const s = side[o], p0 = price[o], b = before[o], a = after[o];
  if (b) after[b] = a; else first[s][p0] = a;
  if (a) before[a] = b; else last[s][p0] = b;
  if (!first[s][p0] && p0 === bests[s]) { let p = p0; if (s) while (p < PRICES && !first[1][p]) p++; else while (p >= 0 && !first[0][p]) p--; bests[s] = p; }
  where[id[o]] = 0; after[o] = spare; spare = o;
}
function rest(i, s, p, q) {
  let o = spare; if (o) spare = after[o]; else o = used++;
  const l = last[s][p]; id[o] = i; price[o] = p; qty[o] = q; before[o] = l; after[o] = 0; side[o] = s;
  if (l) after[l] = o; else first[s][p] = o; last[s][p] = o; where[i] = o;
  if (s ? p < bests[1] : p > bests[0]) bests[s] = p;
}
function trade(i, s, num, p, q) {
  const t = 1 - s;
  while (q && (t ? bests[1] <= p && bests[1] < PRICES : bests[0] >= p && bests[0] >= 0)) {
    const o = first[t][bests[t]], m = Math.min(q, qty[o]);
    said(1, 0, num, id[o], price[o], m, i); q -= m; qty[o] -= m; if (!qty[o]) drop(o);
  }
  return q;
}
let d = 23, made = 0, middle = 100000;
for (let i = 1; i <= n; i++) {
  const a = next(d), b = next(a), c = next(b), roll = a % 100; d = next(c); middle += b % 3 - 1;
  const old = Math.max(0, made - c % 1000);
  if (roll < 50) {
    const s = Math.floor(b / 3) % 2, p = s ? middle - 3 + c % 20 : middle + 3 - c % 20, q = 1 + d % 100, k = ++made;
    said(0, s, i, k, p, q, 0); const left = trade(k, s, i, p, q);
    if (left) if (Math.floor(d / 100) % 10 === 0) said(2, s, i, k, p, left, 0); else rest(k, s, p, left);
  } else if (roll < 90) { const o = where[old]; if (o) { const s = side[o], p = price[o], q = qty[o]; drop(o); said(2, s, i, old, p, q, 0); } else said(4, 0, i, old, 0, 0, 0); }
  else { const o = where[old]; if (o) { const s = side[o], p = middle - 10 + d % 20, q = 1 + Math.floor(d / 20) % 100; drop(o); said(3, s, i, old, p, q, 0); const left = trade(old, s, i, p, q); if (left) rest(old, s, p, left); } else said(5, 0, i, old, 0, 0, 0); }
}
let out = `messages ${n}, reports ${reports}, checksum ${sum}`;
for (const s of [0, 1]) { const p = bests[s]; if (p < 0 || p === PRICES) { out += s ? ", ask none" : ", bid none"; continue; } let q = 0; for (let o = first[s][p]; o; o = after[o]) q += qty[o]; out += `${s ? ", ask" : ", bid"} ${p} x ${q}`; }
console.log(out);
