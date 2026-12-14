// p, compiled by ters (ters/cli/ters.ts), with its runtime. Run: node <this file> [arguments…]

// src/lang/border.ts
var ENTERING = /* @__PURE__ */ new Set(["input", "readLine", "readFile", "listFolder", "fetchText"]);
var nfc = (v) => typeof v === "string" ? v.normalize("NFC") : Array.isArray(v) ? v.map(nfc) : v;
function bordered(world, k, f) {
  const g = f.bind(world);
  if (ENTERING.has(k)) return ((...a) => nfc(g(...a)));
  if (k === "startFetch") return ((u) => {
    const poll = g(u);
    return () => {
      const r = poll();
      return r && "text" in r ? { text: nfc(r.text) } : r;
    };
  });
  return g;
}

// src/lang/std-ids.ts
var ARRAY_OPS = {
  "empty": "builtin.array.empty",
  "of": "builtin.array.of",
  "items": "builtin.array.items",
  "length": "builtin.array.length",
  "at": "builtin.array.at",
  "push": "builtin.array.push",
  "first": "builtin.array.first",
  "rest": "builtin.array.rest",
  "pushFront": "builtin.array.pushFront",
  "slice": "builtin.array.slice",
  "replaceAt": "builtin.array.replaceAt",
  "firstIfAny": "builtin.array.firstIfAny",
  "front": "builtin.array.front",
  "sorted": "builtin.array.sorted"
};
var ARRAY_TAG = "std.array";
var CELL_OPS = {
  "cell": "builtin.cells.cell",
  "formula": "builtin.cells.formula",
  "each": "builtin.cells.each",
  "eachArray": "builtin.cells.eachArray",
  "eachOf": "builtin.cells.eachOf",
  "read": "builtin.cells.read",
  "write": "builtin.cells.write",
  "path": "builtin.cells.path",
  "itemPath": "builtin.cells.itemPath",
  "thenPath": "builtin.cells.thenPath",
  "keyPath": "builtin.cells.keyPath",
  "readAt": "builtin.cells.readAt",
  "writeAt": "builtin.cells.writeAt",
  "insertAt": "builtin.cells.insertAt",
  "removeAt": "builtin.cells.removeAt",
  "changed": "builtin.cells.changed",
  "moveAt": "builtin.cells.moveAt"
};
var CONS = "std.list.cons";
var FALSE = "std.bool.false";
var FILE_INFO_V = "std.file info.file facts";
var FILE_KIND_V = {
  "file": "std.file kind.plain file",
  "folder": "std.file kind.folder",
  "link": "std.file kind.link",
  "special": "std.file kind.special"
};
var HTML_V = {
  "element": "std.html.element",
  "text": "std.html.text",
  "part": "std.html.part",
  "property": "std.attribute.property",
  "on": "std.attribute.on",
  "listen": "std.attribute.listen",
  "listenStereo": "std.attribute.listen in stereo",
  "listeningWhile": "std.attribute.listening while",
  "paint": "std.attribute.paint",
  "render": "std.attribute.render",
  "event": "std.event.event",
  "microphone": "std.input.microphone",
  "recording": "std.input.recording",
  "noInput": "std.input.no input"
};
var INSTANT_V = "std.instant.instant";
var LOCALE_V = "std.locale.locale";
var NIL = "std.list.nil";
var NONE = "std.optional.none";
var PAIR_V = "std.tuple2.tuple";
var SOME = "std.optional.some";
var TICKET_V = {
  "ticket": "std.ticket.ticket",
  "timer": "std.ticket.timer",
  "firstReady": "std.ticket.first ready",
  "at": "std.ticket.at"
};
var TRUE = "std.bool.true";
var UNIT_V = "std.unit.unit";

// src/lang/over.ts
var OutOfSteps = class extends Error {
  constructor() {
    super("didn't finish");
  }
};
var deadline = {};
var madeItem = (i) => {
  if ((i & 65535) === 65535 && deadline.over?.()) throw new OutOfSteps();
};

// src/lang/bytes.ts
var BYTES_V = "std.bytes.bytes";
var CONS2 = "std.list.cons";
var NIL2 = "std.list.nil";
var ItemsList = class _ItemsList {
  b;
  i;
  f = null;
  constructor(b, i) {
    this.b = b;
    this.i = i;
  }
  get tag() {
    return this.i < this.b.length ? CONS2 : NIL2;
  }
  get fields() {
    return this.f ??= this.i < this.b.length ? [this.b[this.i], new _ItemsList(this.b, this.i + 1)] : [];
  }
  // A cons's fields as compiled code reads them (`l.f0 ?? l.fields[0]`),
  // with no pair kept: a walk from the head leaves nothing behind it (C383).
  get f0() {
    return this.i < this.b.length ? this.b[this.i] : void 0;
  }
  get f1() {
    return this.i < this.b.length ? new _ItemsList(this.b, this.i + 1) : void 0;
  }
  // The items from here on, copied.
  items() {
    return Array.prototype.slice.call(this.b, this.i);
  }
  toJSON() {
    return { tag: this.tag, fields: this.fields };
  }
};
function bytesValue(b) {
  return { tag: BYTES_V, fields: [new ItemsList(b, 0)] };
}
function plainBytes(v) {
  const l = v.fields[0];
  if (l instanceof ItemsList) return l.b instanceof Uint8Array ? l.b.slice(l.i) : Uint8Array.from(l.items());
  const out = [];
  for (let c = v.fields[0]; c.tag === CONS2; c = c.fields[1]) out.push(Number(c.fields[0]));
  return Uint8Array.from(out);
}

// src/lang/int.ts
var SMALL = 2 ** 28;
var BIG = 2n ** 28n;
var small = (x) => x < SMALL && x > -SMALL;
var isInt = (x) => typeof x === "bigint" ? x >= BIG || x <= -BIG : Number.isInteger(x) && small(x);
var norm = (b) => b < BIG && b > -BIG ? Number(b) : b;
var big = (x) => typeof x === "bigint" ? x : BigInt(x);
function add(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    const r = a + b;
    if (small(r)) return r;
  }
  return norm(big(a) + big(b));
}
function sub(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    const r = a - b;
    if (small(r)) return r;
  }
  return norm(big(a) - big(b));
}
var neg = (a) => typeof a === "number" ? a === 0 ? 0 : -a : norm(-a);
function quotient(a, b) {
  if (b === 0) return [];
  if (typeof a === "number" && typeof b === "number") {
    const d = a - floorMod(a, b);
    if (small(d)) {
      const q2 = d / b;
      return [q2 === 0 ? 0 : q2];
    }
  }
  const x = big(a), y = big(b), q = x / y, r = x % y;
  return [norm(r !== 0n && r < 0n !== y < 0n ? q - 1n : q)];
}
var floorMod = (a, b) => {
  const r = a % b;
  return r !== 0 && r < 0 !== b < 0 ? r + b : r;
};
function remainder(a, b) {
  if (b === 0) return [];
  if (typeof a === "number" && typeof b === "number") {
    const r2 = floorMod(a, b);
    return [r2 === 0 ? 0 : r2];
  }
  const y = big(b), r = big(a) % y;
  return [norm(r !== 0n && r < 0n !== y < 0n ? r + y : r)];
}
var show = (a) => String(a);
function floorOf(x) {
  const f = Math.floor(x);
  return small(f) ? f === 0 ? 0 : f : norm(BigInt(f));
}

// src/lang/std-values.ts
var listOf = (xs) => xs.reduceRight((tail, x) => ({ tag: "std.list.cons", fields: [x, tail] }), { tag: "std.list.nil", fields: [] });
function itemsOf(l) {
  if (l instanceof ItemsList) return l.items();
  const out = [];
  for (let d = l; d.tag === "std.list.cons"; d = d.fields[1]) out.push(d.fields[0]);
  return out;
}
var floatText = (x) => Number.isInteger(x) ? String(x) : x !== 0 && Math.abs(x) < 1e-6 ? String(x) : String(Math.round(x * 1e9) / 1e9);

// src/lang/array-view.ts
var versionOf = (b) => ({ cur: b, next: null, slot: 0, old: void 0 });
function rerootArray(t) {
  if (t.cur) return;
  const path = [];
  let x = t;
  while (!x.cur) {
    path.push(x);
    x = x.next;
  }
  for (let i = path.length - 1; i >= 0; i--) {
    const y = path[i], b = x.cur, was = b.items[y.slot];
    b.items[y.slot] = y.old;
    y.cur = b;
    y.next = null;
    x.cur = null;
    x.next = y;
    x.slot = y.slot;
    x.old = was;
    x = y;
  }
}
var ArrayView = class {
  constructor(ver, start, n) {
    this.ver = ver;
    this.start = start;
    this.n = n;
    this.f = null;
    this.rest = null;
  }
  // The buffer as this view's version has it.
  get buf() {
    if (!this.ver.cur) rerootArray(this.ver);
    return this.ver.cur;
  }
  get fields() {
    return this.f ??= [this.n, ...this.buf.items.slice(this.start, this.start + this.n)];
  }
  toJSON() {
    return { tag: this.tag, fields: this.fields };
  }
};
ArrayView.prototype.tag = ARRAY_TAG;
var arrayOf = (xs, from = 0, to = xs.length) => {
  const n = to - from, room = Math.max(4, n), items2 = new Array(n + 2 * room).fill(0);
  for (let i = 0; i < n; i++) items2[room + i] = xs[from + i];
  return new ArrayView(versionOf({ items: items2, lo: room, hi: room + n }), room, n);
};
var isByte = (x) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 255 && !Object.is(x, -0);
var byteArray = (b) => new ArrayView(versionOf({ items: b, lo: 0, hi: b.length }), 0, b.length);
var arrayOfItems = (l) => {
  if (l instanceof ItemsList && l.b instanceof Uint8Array) return byteArray(l.b.slice(l.i));
  const xs = l instanceof ItemsList && l.i === 0 && Array.isArray(l.b) ? l.b : itemsOf(l);
  return xs.length >= 16 && xs.every(isByte) ? byteArray(Uint8Array.from(xs)) : arrayOf(xs);
};
var rangeArray = (n) => {
  const k = Math.max(0, n);
  if (k >= 16 && k <= 256) {
    const b = new Uint8Array(k);
    for (let i = 0; i < k; i++) b[i] = i;
    return byteArray(b);
  }
  const xs = new Array(k);
  for (let i = 0; i < k; i++) {
    madeItem(i);
    xs[i] = i;
  }
  return new ArrayView(versionOf({ items: xs, lo: 0, hi: k }), 0, k);
};
var arrayTaking = (xs) => new ArrayView(versionOf({ items: xs, lo: 0, hi: xs.length }), 0, xs.length);
var arrayView = (a) => a instanceof ArrayView ? a : arrayOf(a.fields, 1);
var pushBack = (a, x) => {
  const v = arrayView(a), b = v.buf, end = v.start + v.n;
  if (end === b.hi && end < b.items.length) {
    b.items[end] = x;
    b.hi++;
    v.ver.shared = true;
    return new ArrayView(v.ver, v.start, v.n + 1);
  }
  const w = arrayOf(b.items, v.start, end);
  w.buf.items[w.start + w.n] = x;
  w.buf.hi++;
  return new ArrayView(w.ver, w.start, w.n + 1);
};
var pushFront = (a, x) => {
  const v = arrayView(a), b = v.buf;
  if (v.start === b.lo && v.start > 0) {
    b.items[v.start - 1] = x;
    b.lo--;
    v.ver.shared = true;
    return new ArrayView(v.ver, v.start - 1, v.n + 1);
  }
  const n = v.n, room = Math.max(16, 2 * n), items2 = new Array(room + n + 4).fill(0);
  for (let i = 0; i < n; i++) items2[room + i] = b.items[v.start + i];
  items2[room - 1] = x;
  return new ArrayView(versionOf({ items: items2, lo: room - 1, hi: room + n }), room - 1, n + 1);
};
var pushFrontOwned = (a, x) => {
  if (!(a instanceof ArrayView) || a.n === 0 || a.rest) return pushFront(a, x);
  const b = a.ver.cur;
  if (!b || a.start !== b.lo || a.start === 0) return pushFront(a, x);
  b.items[a.start - 1] = x;
  b.lo--;
  const v = a;
  v.start--;
  v.n++;
  v.f = null;
  return a;
};
var pushOwned = (a, x) => {
  if (!(a instanceof ArrayView) || a.rest || !a.ver.cur) return pushBack(a, x);
  const b = a.ver.cur, end = a.start + a.n;
  if (end !== b.hi) return pushBack(a, x);
  if (end >= b.items.length) {
    const n = a.n, items2 = new Array(2 * n + 8).fill(0);
    for (let i = 0; i < n; i++) items2[i] = b.items[a.start + i];
    items2[n] = x;
    return new ArrayView(versionOf({ items: items2, lo: 0, hi: n + 1 }), 0, n + 1);
  }
  b.items[end] = x;
  b.hi++;
  if (a.n === 0) return new ArrayView(a.ver, a.start, 1);
  const v = a;
  v.n++;
  v.f = null;
  return a;
};
var sliceOf = (a, from, count) => {
  const v = arrayView(a), n = v.n;
  const f = Math.max(0, Math.min(n, Number(from))), c = Math.max(0, Math.min(n - f, Number(count)));
  if (f === 0 && c === n) return v;
  const size = v.ver.cur ? v.ver.cur.items.length : v.buf.items.length;
  if (size > 256 && c < 64) return arrayOf(v.buf.items, v.start + f, v.start + f + c);
  v.ver.shared = true;
  return new ArrayView(v.ver, v.start + f, c);
};
var replaceIn = (a, i, x) => {
  const v = a instanceof ArrayView ? a : arrayView(a), k = typeof i === "number" ? i : Number(i);
  if (!(k >= 0 && k < v.n && Math.floor(k) === k)) return v;
  const t = v.ver;
  if (!t.cur) rerootArray(t);
  const b = t.cur, slot2 = v.start + k, items2 = b.items;
  const newest = t.shared ? { cur: b, next: null, slot: 0, old: void 0, shared: true } : { cur: b, next: null, slot: 0, old: void 0 };
  t.cur = null;
  t.next = newest;
  t.slot = slot2;
  t.old = items2[slot2];
  if (items2 instanceof Uint8Array && !isByte(x)) b.items = Array.from(items2);
  b.items[slot2] = x;
  return new ArrayView(newest, v.start, v.n);
};
var replaceOwned = (a, i, x) => {
  let v = a instanceof ArrayView ? a : arrayView(a), t = v.ver;
  const k = typeof i === "number" ? i : Number(i);
  if (!(k >= 0 && k < v.n && Math.floor(k) === k)) return v;
  if (!t.cur && !v.rest) {
    v = arrayOf(v.buf.items, v.start, v.start + v.n);
    t = v.ver;
  }
  if (t.shared || !t.cur || v.rest) return replaceIn(v, i, x);
  const b = t.cur;
  if (b.items instanceof Uint8Array && !isByte(x)) b.items = Array.from(b.items);
  b.items[v.start + k] = x;
  return v;
};
var itemsIn = (a) => {
  const v = arrayView(a);
  return v.buf.items.slice(v.start, v.start + v.n);
};
var emptyFor = (n) => {
  const k = Math.min(Math.max(4, Number(n) || 0), 1 << 20);
  return new ArrayView(versionOf({ items: new Array(4 + k).fill(0), lo: 4, hi: 4 }), 4, 0);
};

// src/lang/text.ts
var wide = /[\uD800-\uDFFF]/;
var hostLocale = () => {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().locale || "und";
  } catch {
    return "und";
  }
};
var hostZone = () => {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
var zoneFormats = /* @__PURE__ */ new Map();
function zoneOffset(zone, seconds) {
  let f = zoneFormats.get(zone);
  if (f === void 0) {
    try {
      f = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" });
    } catch {
      f = null;
    }
    zoneFormats.set(zone, f);
  }
  if (!f || !Number.isFinite(seconds)) return [];
  const name = f.formatToParts(new Date(seconds * 1e3)).find((p) => p.type === "timeZoneName")?.value ?? "";
  const m = /^GMT(?:([+-−])(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?)?$/.exec(name);
  if (!m) return [];
  if (!m[1]) return [0];
  const off = Number(m[2]) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
  return [m[1] === "+" ? off : -off];
}
function find(t, part) {
  const out = [];
  for (let i = t.indexOf(part); i >= 0 && i <= t.length; i = t.indexOf(part, i + 1)) {
    out.push(i);
    if (i === t.length) break;
  }
  if (!out.length || !wide.test(t)) return out;
  const at = /* @__PURE__ */ new Map();
  let k = 0;
  for (let u = 0; u <= t.length; k++) {
    at.set(u, k);
    if (u === t.length) break;
    u += t.codePointAt(u) > 65535 ? 2 : 1;
  }
  return out.filter((u) => at.has(u)).map((u) => at.get(u));
}
function less(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  if (i === n) return a.length < b.length;
  const x = a.charCodeAt(i), y = b.charCodeAt(i), px = x >= 55296 && x <= 57343, py = y >= 55296 && y <= 57343;
  return px === py ? x < y : py;
}

// src/lang/table.ts
var HOLE = Symbol("hole");
var UNDEF = Symbol("undefined");
var slot = (k) => typeof k === "number" && (k | 0) === k && k >= 0;
var DirectMap = class _DirectMap {
  // a[i] holds key b + i (C60: a counter's keys, some removed, slide up).
  a = [];
  b = 0;
  n = 0;
  o = null;
  constructor(from) {
    if (from instanceof _DirectMap && !from.o) {
      this.a = from.a.slice();
      this.b = from.b;
      this.n = from.n;
      return;
    }
    if (from) for (const [k, v] of from) this.set(k, v);
  }
  get size() {
    return this.o ? this.o.size : this.n;
  }
  get(k) {
    if (this.o) return this.o.get(k);
    if (slot(k)) {
      const v = this.a[k - this.b];
      return v === HOLE || v === UNDEF ? void 0 : v;
    }
    return void 0;
  }
  has(k) {
    if (this.o) return this.o.has(k);
    if (!slot(k)) return false;
    const v = this.a[k - this.b];
    return v !== void 0 && v !== HOLE;
  }
  set(k, v) {
    if (this.o) {
      this.o.set(k, v);
      return this;
    }
    const x = v === void 0 ? UNDEF : v;
    if (slot(k)) {
      const i = k - this.b, a = this.a;
      if (i >= 0 && i < a.length) {
        if (a[i] === HOLE) this.n++;
        a[i] = x;
        return this;
      }
      if (this.place(k)) {
        this.a[k - this.b] = x;
        this.n++;
        return this;
      }
    }
    const o = /* @__PURE__ */ new Map();
    this.a.forEach((w, j) => {
      if (w !== HOLE) o.set(this.b + j, w === UNDEF ? void 0 : w);
    });
    this.a = [];
    this.n = 0;
    this.b = 0;
    (this.o = o).set(k, v);
    return this;
  }
  // Room for key k, its live keys moved so the slots run from the least
  // live key (or k) on, with as many again free past them: false when
  // those are over twice the keys there and 64 apart.
  place(k) {
    const a = this.a;
    let f = 0, l = a.length - 1;
    if (this.n === 0) {
      f = 0;
      l = -1;
    } else {
      while (a[f] === HOLE) f++;
      while (a[l] === HOLE) l--;
    }
    const lo = this.n ? Math.min(k, this.b + f) : k, hi = this.n ? Math.max(k, this.b + l) : k;
    const width = hi - lo + 1;
    if (width > 2 * (this.n + 1) + 64) return false;
    const front = k < this.b + f && this.n ? width : 0;
    const len = Math.max(16, 2 * width + front);
    const na = new Array(len).fill(HOLE);
    const nb = lo - front;
    for (let j = f; j <= l; j++) na[this.b + j - nb] = a[j];
    this.a = na;
    this.b = nb;
    return true;
  }
  delete(k) {
    if (this.o) return this.o.delete(k);
    if (!slot(k)) return false;
    const i = k - this.b;
    if (!(i >= 0 && i < this.a.length) || this.a[i] === HOLE) return false;
    this.a[i] = HOLE;
    this.n--;
    return true;
  }
  *entries() {
    if (this.o) {
      yield* this.o.entries();
      return;
    }
    const a = this.a;
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (v !== HOLE) yield [this.b + i, v === UNDEF ? void 0 : v];
    }
  }
  *keys() {
    for (const [k] of this.entries()) yield k;
  }
  *values() {
    for (const [, v] of this.entries()) yield v;
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  forEach(f) {
    for (const [k, v] of this.entries()) f(v, k, this);
  }
};
var directTable = () => new Table(new DirectMap(), true);
var directRead = (t, key, none) => {
  const m = t.m, v = m.get(key);
  return v === void 0 && !m.has(key) ? none : v;
};
var first = (k) => k.f0 ?? k.fields[0];
var second = (k) => k.f1 ?? k.fields[1];
var PairMap = class {
  o = /* @__PURE__ */ new Map();
  size = 0;
  constructor(from) {
    if (from) {
      for (const [a, m] of from.o) this.o.set(a, new Map(m));
      this.size = from.size;
    }
  }
  get(k) {
    return this.o.get(first(k))?.get(second(k));
  }
  has(k) {
    return this.o.get(first(k))?.has(second(k)) ?? false;
  }
  set(k, v) {
    const a = first(k);
    let m = this.o.get(a);
    if (!m) this.o.set(a, m = /* @__PURE__ */ new Map());
    const b = second(k);
    if (!m.has(b)) this.size++;
    m.set(b, v);
    return this;
  }
  delete(k) {
    const m = this.o.get(first(k));
    if (!m || !m.delete(second(k))) return false;
    this.size--;
    return true;
  }
  *entries() {
    for (const m of this.o.values()) for (const v of m.values()) yield [keyOf(void 0, v), v];
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  *keys() {
    for (const [k] of this.entries()) yield k;
  }
  *values() {
    for (const [, v] of this.entries()) yield v;
  }
  forEach(f) {
    for (const [k, v] of this.entries()) f(v, k, this);
  }
};
var pairTable = () => new Table(new PairMap(), true);
var pairRead = (t, key, none) => {
  const m = t.m, v = m.get(key);
  return v === void 0 && !m.has(key) ? none : valueOf(v);
};
var pairPut = (t, key, v) => change(t, key, true, new Keyed(key, v));
var pairRemove = (t, key) => change(t, key, false);
var pairPutOwned = (t, key, v) => changeOwned(t, key, true, new Keyed(key, v));
var pairRemoveOwned = (t, key) => changeOwned(t, key, false);
var Table = class {
  // The newest version holds the JS Map; an older one, the change from the
  // version after it: `key` was absent (had false) or `old`.
  cur;
  next = null;
  key = void 0;
  had = false;
  old = void 0;
  shared;
  // Its entries (a set's items) in compare's order, once listed: a
  // version's entries never change, so a map read many times (an index's
  // postings) is sorted once (C72).
  listed = void 0;
  // Its keys in compare's order, once listed, the same way.
  keyed = void 0;
  constructor(m, shared = false) {
    this.cur = m;
    this.shared = shared;
  }
  get m() {
    reroot(this);
    return this.cur;
  }
};
function reroot(t) {
  if (t.cur) return;
  const path = [];
  let x = t;
  while (!x.cur) {
    path.push(x);
    x = x.next;
  }
  for (let i = path.length - 1; i >= 0; i--) {
    const y = path[i], m = x.cur;
    const had = m.has(y.key), old = m.get(y.key);
    if (y.had) m.set(y.key, y.old);
    else m.delete(y.key);
    y.cur = m;
    y.next = null;
    x.cur = null;
    x.next = y;
    x.key = y.key;
    x.had = had;
    x.old = old;
    x = y;
  }
}
function change(t, key, set, v) {
  if (t.shared) {
    const m2 = t.m instanceof DirectMap ? new DirectMap(t.m) : t.m instanceof PairMap ? new PairMap(t.m) : new Map(t.m);
    if (set) m2.set(key, v);
    else m2.delete(key);
    return new Table(m2);
  }
  const m = t.m, had = m.has(key), old = m.get(key);
  if (!set && !had) return t;
  if (set) m.set(key, v);
  else m.delete(key);
  const n = new Table(m);
  t.cur = null;
  t.next = n;
  t.key = key;
  t.had = had;
  t.old = old;
  return n;
}
function changeOwned(t, key, set, v) {
  if (t.shared || !t.cur) return change(t, key, set, v);
  if (set) t.cur.set(key, v);
  else if (!t.cur.delete(key)) return t;
  t.listed = t.keyed = void 0;
  return t;
}
var tablePutOwned = (t, key, v) => {
  const h = held(key);
  return changeOwned(t, h, true, h === key ? v : new Keyed(key, v));
};
var tableRemoveOwned = (t, key) => changeOwned(t, held(key), false);
var keyOrder = (a, b) => {
  if (typeof a === "string") return a === b ? 0 : less(a, b) ? -1 : 1;
  if (typeof a === "object" && a !== null) {
    const x = a.fields, y = b.fields;
    for (let i = 0; i < x.length; i++) {
      const c = keyOrder(x[i], y[i]);
      if (c) return c;
    }
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
};
var Keyed = class {
  key;
  value;
  constructor(key, value) {
    this.key = key;
    this.value = value;
  }
};
var plain = /^[^"\\\u0000-\u001f]*$/;
var spelling = (x) => {
  if (typeof x === "string") return plain.test(x) ? `"${x}"` : JSON.stringify(x);
  if (typeof x !== "object" || x === null) return String(x);
  const fs = x.fields;
  let s = "(";
  for (let i = 0; i < fs.length; i++) s += (i ? "," : "") + spelling(fs[i]);
  return s + ")";
};
var SPELT = 1 << 20;
var spelt = /* @__PURE__ */ new Map();
var nSpelt = 0;
var kept = (fs) => {
  let m = spelt;
  for (let i = 0; i < fs.length; i++) {
    const p = fs[i];
    if (typeof p !== "string" && typeof p !== "number") return null;
    let n = m.get(p);
    if (i === fs.length - 1) {
      if (n === void 0) {
        if (++nSpelt > SPELT) {
          spelt = /* @__PURE__ */ new Map();
          nSpelt = 0;
          return null;
        }
        n = spelling({ fields: fs });
        m.set(p, n);
      }
      return n;
    }
    if (n === void 0) m.set(p, n = /* @__PURE__ */ new Map());
    m = n;
  }
  return null;
};
var held = (key) => {
  if (typeof key !== "object" || key === null) return key;
  const fs = key.fields;
  return fs.length && kept(fs) || spelling(key);
};
var valueOf = (v) => v instanceof Keyed ? v.value : v;
var tableRead = (t, key, none) => {
  const h = held(key), v = t.m.get(h);
  return v === void 0 && !t.m.has(h) ? none : valueOf(v);
};
var keyOf = (k, v) => v instanceof Keyed ? v.key : k;
function direct(m) {
  if (!(m instanceof DirectMap) || m.o) return null;
  const ks = [], vs = [], a = m.a, b = m.b;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (v !== HOLE) {
      ks.push(b + i);
      vs.push(v === UNDEF ? void 0 : v);
    }
  }
  return { ks, vs };
}
function numberKeys(m) {
  if (m instanceof DirectMap && !m.o) {
    const ks2 = new Array(m.n), a = m.a, b = m.b;
    for (let i = 0, j = 0; j < ks2.length; i++) if (a[i] !== HOLE) ks2[j++] = b + i;
    return new ItemsList(ks2, 0);
  }
  const ks = [];
  let sorted = true;
  for (const k of m.keys()) {
    if (typeof k !== "number") return null;
    if (sorted && ks.length && k < ks[ks.length - 1]) sorted = false;
    ks.push(k);
  }
  if (!sorted) ks.sort((a, b) => a - b);
  return new ItemsList(ks, 0);
}
function numberEntries(m) {
  const d = direct(m);
  const ks = d ? d.ks : [], vs = d ? d.vs : [];
  let sorted = true;
  if (!d) for (const [k, v] of m) {
    if (typeof k !== "number") return null;
    if (sorted && ks.length && k < ks[ks.length - 1]) sorted = false;
    ks.push(k);
    vs.push(v);
  }
  const at = sorted ? null : ks.map((_, i) => i).sort((a, b) => ks[a] - ks[b]);
  let out = { tag: NIL, fields: [] };
  for (let i = ks.length - 1; i >= 0; i--) {
    const j = at ? at[i] : i;
    out = { tag: CONS, fields: [{ tag: PAIR_V, fields: [ks[j], vs[j]] }, out] };
  }
  return out;
}

// src/lang/gpu-device.ts
var live = 0;
var unsure = false;
var loose = /* @__PURE__ */ new Set();
var freed = typeof FinalizationRegistry === "undefined" ? null : new FinalizationRegistry((b) => b.destroy());
var GpuItems = class {
  onGpu = true;
  buffer;
  n;
  words;
  items;
  // How many cells hold it, and whether its buffer went back.
  cells = 0;
  gone = false;
  back;
  // A list made on the GPU (C376b): made again as written, for a frame
  // drawn without WebGPU, which can't wait for `items()`.
  cpu;
  constructor(buffer, n, words, items2, back, cpu) {
    this.buffer = buffer;
    this.n = n;
    this.words = words;
    this.back = back;
    this.cpu = cpu;
    this.items = () => this.gone ? Promise.reject(new Error("a list kept on the GPU was written over: no cell holds it")) : items2();
    freed?.register(this, buffer, this);
    if (back) {
      live++;
      loose.add(this);
    }
  }
  // Its buffer to its kernel, the collector's hold on it let go.
  giveBack() {
    if (this.gone || !this.back) return;
    this.gone = true;
    live--;
    freed?.unregister(this);
    this.back(this.buffer);
  }
};
var LOOK = 4096;
function keptIn(v, into) {
  const todo = [v], seen = /* @__PURE__ */ new Set();
  for (let x; todo.length; ) {
    x = todo.pop();
    if (typeof x === "function") {
      if (!x[Symbol.for("ters.cell")]) unsure = true;
      continue;
    }
    if (typeof x !== "object" || x === null || seen.has(x)) continue;
    if (x instanceof GpuItems) {
      into.add(x);
      continue;
    }
    if (Array.isArray(x) || ArrayBuffer.isView(x) || x instanceof ArrayBuffer || x instanceof Map || x instanceof Set) continue;
    const tag = x.tag;
    if (tag === CONS || tag === NIL || x.$c !== void 0) continue;
    seen.add(x);
    if (seen.size > LOOK) {
      unsure = true;
      return;
    }
    const fs = x.fields;
    if (Array.isArray(fs)) todo.push(...fs);
    for (const k in x) if (k !== "fields") todo.push(x[k]);
  }
}
function cellHolds(was, now) {
  if (!live || unsure) return;
  const a = /* @__PURE__ */ new Set(), b = /* @__PURE__ */ new Set();
  if (was !== void 0) keptIn(was, a);
  keptIn(now, b);
  for (const g of b) if (!a.has(g)) g.cells++;
  for (const g of a) if (!b.has(g) && --g.cells === 0) loose.add(g);
}
function cellsQuiet() {
  if (!loose.size) return;
  const gs = [...loose];
  loose.clear();
  if (unsure) return;
  for (const g of gs) if (g.cells === 0) g.giveBack();
}

// src/lang/cells.ts
var CLEAN = 0;
var CHECK = 1;
var DIRTY = 2;
var DEEPEST = 100;
var Deeper = class extends Error {
  node;
  constructor(node) {
    super("a formula read deeper than the stack goes");
    this.node = node;
  }
};
var placeOf = (row) => {
  if (row.i < 0) return null;
  const up = row.up ? row.up() : [];
  return up && [...up, { item: row.i }];
};
var LIST_AT = /* @__PURE__ */ new WeakMap();
var KEPT = /* @__PURE__ */ new WeakMap();
var CELL = Symbol.for("ters.cell");
var nodeOf = (v) => typeof v === "function" ? v[CELL] ?? null : null;
var PATH = Symbol("path");
var stepsOf = (v) => typeof v === "function" ? v[PATH] ?? null : null;
function setItem(t, i, x) {
  if (t.items instanceof Float64Array && typeof x !== "number") t.items = Array.from(t.items);
  t.items[i] = x;
}
var TAPE = Symbol("tape");
var TAPE_FROM = 4800;
function longList(v, views) {
  let d = v, n = 0;
  for (; n < TAPE_FROM && d && typeof d === "object" && d.tag === views.cons; n++) d = d.fields[1];
  return n === TAPE_FROM;
}
var tapeOf = (n) => n[TAPE];
function taped(n, lists) {
  const had = tapeOf(n);
  if (had) return had;
  const xs = lists.from(n.value);
  const t = { items: xs.every((x) => typeof x === "number") ? Float64Array.from(xs) : xs.slice(), lists, list: void 0 };
  n[TAPE] = t;
  Object.defineProperty(n, "value", {
    configurable: true,
    enumerable: true,
    get: () => t.list ??= lists.to(Array.from(t.items)),
    // A whole value written: the tape is gone, the value kept as it is.
    set: (v) => {
      delete n[TAPE];
      Object.defineProperty(n, "value", { value: v, writable: true, configurable: true, enumerable: true });
    }
  });
  return t;
}
var pathValue = (steps) => {
  const p = () => {
    throw new Error("a path is used by read at and the edits, not called");
  };
  p[PATH] = steps;
  return p;
};
var ITEM_OPS = { readItem: "builtin.cells.readItem", writeItem: "builtin.cells.writeItem" };
var itemPathOf = (p, i) => {
  const s = stepsOf(p);
  return pathValue(s.length === 0 ? [{ item: i }] : [...s, { item: i }]);
};
var isArray = (v) => v instanceof ArrayView;
var itemsOfList = (v, lists) => isArray(v) ? itemsIn(v) : lists.from(v);
var arrayItem = (a, i) => i >= 0 && i < a.n ? a.buf.items[a.start + i] : void 0;
var keyOf2 = (steps) => steps.map((s) => "item" in s ? `i${s.item}/` : "field" in s ? `f${s.field}/` : "k/").join("");
function meets(p, key) {
  if (!p.includes("*") && !p.endsWith("=")) return p.startsWith(key) || key.startsWith(p);
  const only = p.endsWith("="), ps = (only ? p.slice(0, -1) : p).split("/"), ks = key.split("/");
  ps.pop();
  ks.pop();
  const n = Math.min(ps.length, ks.length);
  for (let i = 0; i < n; i++) if (ps[i] !== ks[i] && !(ps[i] === "*" && ks[i].startsWith("i"))) return false;
  return ks.length <= ps.length || !only;
}
function inside(p, key) {
  const ps = p.split("/"), ks = key.split("/");
  ps.pop();
  ks.pop();
  if (ks.length < ps.length) return -1;
  for (let i = 0; i < ps.length; i++) if (ps[i] !== ks[i] && !(ps[i] === "*" && ks[i].startsWith("i"))) return -1;
  return ps.length;
}
function replaced(v, old, now, lists, depth) {
  if (v === old) return now;
  if (depth > 8 || typeof v !== "object" || v === null || !("fields" in v)) return v;
  if (isArray(v)) {
    const xs = itemsIn(v);
    let ys = null;
    xs.forEach((x, i) => {
      const y = replaced(x, old, now, lists, depth);
      if (y !== x) (ys ??= xs.slice())[i] = y;
    });
    return ys ? arrayOf(ys) : v;
  }
  const d = v, list2 = !!lists.views?.isList(v);
  if (d.tag === old.tag && !list2) return v;
  let fields = null;
  d.fields.forEach((x, i) => {
    const y = replaced(x, old, now, lists, list2 && i === d.fields.length - 1 ? depth : depth + 1);
    if (y !== x) (fields ??= d.fields.slice())[i] = y;
  });
  return fields ? { tag: d.tag, fields } : v;
}
function partOf(v, steps, lists) {
  const views = lists.views;
  if (!views || steps.some((s) => "key" in s)) return partAt(v, steps, lists);
  for (const s of steps) {
    if (v === void 0 || typeof v !== "object" || v === null || !("fields" in v)) return void 0;
    if ("field" in s) {
      v = v.fields[s.field];
      continue;
    }
    if (isArray(v)) {
      v = arrayItem(v, s.item);
      continue;
    }
    let d = v;
    for (let i = 0; i < s.item && d.tag === views.cons; i++) d = d.fields[1];
    if (d.tag !== views.cons) return void 0;
    v = d.fields[0];
  }
  return v;
}
function timesIn(v, x, lists) {
  const views = lists.views;
  if (!views || isArray(v)) return itemsOfList(v, lists).filter((y) => y === x).length;
  let n = 0;
  for (let d = v; d && d.tag === views.cons; d = d.fields[1]) if (d.fields[0] === x) n++;
  return n;
}
var sameData = (a, b) => {
  if (a === b) return true;
  if (typeof a === "bigint" || typeof b === "bigint") return (typeof a === "bigint" || typeof a === "number") && (typeof b === "bigint" || typeof b === "number") && BigInt(a) === BigInt(b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const d = a, e = b;
  return d.tag === e.tag && Array.isArray(d.fields) && Array.isArray(e.fields) && d.fields.length === e.fields.length && d.fields.every((x, i) => sameData(x, e.fields[i]));
};
var keyed = (xs, s, lists) => xs.findIndex((x) => {
  const k = partAt(x, s.by, lists);
  return k !== void 0 && sameData(k, s.key);
});
function resolved(v, steps, lists) {
  if (!steps.some((s) => "key" in s)) return steps;
  const out = [];
  let here = v;
  for (const s of steps) {
    const step = "key" in s ? { item: here === void 0 ? -1 : keyed(itemsOfList(here, lists), s, lists) } : s;
    out.push(step);
    here = here === void 0 ? void 0 : partAt(here, [step], lists);
  }
  return out;
}
function partAt(v, steps, lists) {
  for (const s of steps) {
    if ("field" in s) v = v.fields[s.field];
    else if (isArray(v) && !("key" in s)) {
      const x = arrayItem(v, s.item);
      if (x === void 0) return void 0;
      v = x;
    } else {
      const xs = itemsOfList(v, lists), i = "key" in s ? keyed(xs, s, lists) : s.item;
      if (!(i >= 0 && i < xs.length)) return void 0;
      v = xs[i];
    }
  }
  return v;
}
function changeAt(v, steps, change2, lists) {
  if (!steps.length) return change2(v) ?? v;
  const [first2, ...rest] = steps;
  const s = "key" in first2 ? { item: keyed(itemsOfList(v, lists), first2, lists) } : first2;
  if ("field" in s) {
    const d = v, inner2 = changeAt(d.fields[s.field], rest, change2, lists);
    if (inner2 === d.fields[s.field]) return v;
    const fields = d.fields.slice();
    fields[s.field] = inner2;
    return { tag: d.tag, fields };
  }
  if (isArray(v)) {
    const x = arrayItem(v, s.item);
    if (x === void 0) return v;
    const inner2 = changeAt(x, rest, change2, lists);
    return inner2 === x ? v : replaceIn(v, s.item, inner2);
  }
  const xs = lists.from(v);
  if (!(s.item >= 0 && s.item < xs.length)) return v;
  const inner = changeAt(xs[s.item], rest, change2, lists);
  if (inner === xs[s.item]) return v;
  const ys = xs.slice();
  ys[s.item] = inner;
  return lists.to(ys);
}
var MAX_DIFFERENCES = 16;
function differences(a, b, lists) {
  const out = [];
  const views = lists.views;
  const go = (x, y, at) => {
    if (x === y) return true;
    if (isArray(x) && isArray(y)) {
      if (x.n !== y.n) {
        out.push({ at, a: x, b: y, sure: true });
        return out.length <= MAX_DIFFERENCES;
      }
      const xs = itemsIn(x), ys = itemsIn(y);
      for (let i = 0; i < xs.length; i++) if (xs[i] !== ys[i] && !go(xs[i], ys[i], [...at, { item: i }])) return false;
      return true;
    }
    if (views && views.isList(x) && views.isList(y)) {
      const apart = [];
      let p = x, q = y, i = 0;
      if (q.tag === views.cons && q.fields[1] === p || p.tag === views.cons && p.fields[1] === q) {
        out.push({ at, a: x, b: y, sure: true });
        return out.length <= MAX_DIFFERENCES;
      }
      for (; p !== q && p.tag === views.cons && q.tag === views.cons; i++, p = p.fields[1], q = q.fields[1]) {
        if (p.fields[0] !== q.fields[0]) apart.push([i, p.fields[0], q.fields[0]]);
      }
      if (p === q || p.tag !== views.cons && q.tag !== views.cons) {
        for (const [i2, u, w] of apart) if (!go(u, w, [...at, { item: i2 }])) return false;
        return true;
      }
      out.push({ at, a: x, b: y, sure: true });
      return out.length <= MAX_DIFFERENCES;
    } else if (typeof x === "object" && typeof y === "object" && x !== null && y !== null && "fields" in x && "fields" in y) {
      const d = x, e = y;
      if (d.tag === e.tag && d.fields.length === e.fields.length && !(views && (views.isList(x) || views.isList(y))) && !isArray(x) && !isArray(y)) {
        for (let i = 0; i < d.fields.length; i++) if (!go(d.fields[i], e.fields[i], [...at, { field: i }])) return false;
        return true;
      }
    }
    out.push({ at, a: x, b: y, sure: false });
    return out.length <= MAX_DIFFERENCES;
  };
  return go(a, b, []) ? out : null;
}
function inserted(a, b, lists) {
  const views = lists.views;
  if (a !== b && isArray(a) && isArray(b)) return insertedInto(itemsIn(a), itemsIn(b));
  if (a === b || !views || !views.isList(a) || !views.isList(b)) return null;
  let p = a, q = b, at = 0;
  for (; p !== q && p.tag === views.cons && q.tag === views.cons && p.fields[0] === q.fields[0]; at++) {
    p = p.fields[1];
    q = q.fields[1];
  }
  if (p === q) return [];
  if (p.tag !== views.cons) {
    const out = [];
    for (; q.tag === views.cons && out.length <= 32; q = q.fields[1]) out.push({ at: [], kind: "insert", i: at++ });
    return out;
  }
  return insertedInto(lists.from(a), lists.from(b));
}
function insertedInto(xs, ys) {
  if (ys.length < xs.length) return null;
  let k = 0;
  while (k < xs.length && xs[k] === ys[k]) k++;
  let e = 0;
  while (e < xs.length - k && xs[xs.length - 1 - e] === ys[ys.length - 1 - e]) e++;
  if (k + e < xs.length) return null;
  const out = [];
  for (let i = k; i < ys.length - e; i++) out.push({ at: [], kind: "insert", i });
  return out;
}
var listEdits = {
  insert: (xs, i, x) => {
    const ys = xs.slice();
    ys.splice(Math.max(0, Math.min(i, xs.length)), 0, x);
    return ys;
  },
  remove: (xs, i) => i >= 0 && i < xs.length ? [...xs.slice(0, i), ...xs.slice(i + 1)] : void 0,
  move: (xs, from, to) => {
    if (!(from >= 0 && from < xs.length && to >= 0 && to < xs.length) || from === to) return void 0;
    const ys = xs.slice(), [x] = ys.splice(from, 1);
    ys.splice(to, 0, x);
    return ys;
  }
};
var VIEWS = /* @__PURE__ */ new WeakMap();
var PLAIN = /* @__PURE__ */ new WeakSet();
var keyIs = (a, b) => a.length <= b.length && a.every((s, i) => "item" in s ? "item" in b[i] && b[i].item === s.item : "field" in s && "field" in b[i] && b[i].field === s.field);
function shifted(i, e) {
  if (i < 0) return i;
  if (e.kind === "insert") return i >= e.i ? i + 1 : i;
  if (e.kind === "remove") return i === e.i ? -1 : i > e.i ? i - 1 : i;
  if (e.kind === "move") {
    if (i === e.from) return e.to;
    if (e.from < e.to && i > e.from && i <= e.to) return i - 1;
    if (e.from > e.to && i >= e.to && i < e.from) return i + 1;
  }
  return i;
}
var NoValue = class extends Error {
};
var Pending = class extends Error {
  ready;
  // Where the run stopped, kept (the evaluator's machine, L59): once ready,
  // this goes on from there and streams the run's values. Without it, the
  // run is taken back and runs again from the start (null: it stopped
  // inside a builtin's call, which can't be kept).
  resume;
  // Whether asking again from the start gets further: a fetch's reply is
  // kept, so it does; a timer (C40) would start again, so it doesn't.
  again;
  // Held (C61 c′, a map on a page's workers): the page shows nothing and
  // takes no other event till the run goes on and ends, as if it hadn't
  // waited.
  hold;
  constructor(ready, what, again = true) {
    super(`still waiting for ${what}`);
    this.ready = ready;
    this.again = again;
  }
};
var Cells = class {
  current = null;
  owner = null;
  queue = [];
  batching = 0;
  // How many formulas' runs are going, one inside another (DEEPEST).
  depth = 0;
  // Every formula and watcher run, for showing what work was done.
  runs = 0;
  // Every row each made, the same (L99).
  rowsMade = 0;
  onRun = null;
  // How each watcher's update runs, the formulas it checks included: a page
  // gives each one its own step budget (html.ts).
  around = (update) => update();
  same;
  // Where a row's reads through its item's view go while each makes it.
  row = null;
  shape = null;
  compared = null;
  // Each cell's place in the order cells were made, told when it's made
  // and with each write: a page with sound sends its writes to the audio
  // thread's run of main, whose cells were made in the same order
  // (AUDIO.md, audio-page.ts).
  made = 0;
  order = /* @__PURE__ */ new WeakMap();
  onCell = null;
  // While a list, each cell made goes on it with the value it was made
  // with: the editor's preview hands what a page did across to the same
  // page compiled (handOver, below).
  kept = null;
  // With `at`, v is the new part at that place (an edit, L98), not the
  // whole value.
  onWrite = null;
  // The event a page's handler is running for (html.ts), the same object
  // through its retries and resumes, so the world remembers a fetch for
  // that event alone (L59c, browser.ts). Formulas and watchers run outside
  // any event: what a view fetched is the page's.
  event = null;
  // The plain State handler (STABLE-REFERENCES.md §2, L99e): for a program
  // with no formula, watcher, each or page, nothing ever reads a cell
  // reactively, so a write is a store and a read a load. Nothing is
  // compared, copied out of views (there are none) or diffed: writing a
  // list of n items costs 1, not n. Prior art: the State effect's handler
  // (std State, L16a), which this is.
  plain;
  constructor(same = Object.is, plain2 = false) {
    this.same = same;
    this.plain = plain2;
  }
  node(compute, value, label, watcher = false) {
    const n = { value, state: compute ? DIRTY : CLEAN, compute, sources: [], observers: /* @__PURE__ */ new Set(), watcher, owned: [], label, runs: 0, disposed: false };
    if (this.owner) this.owner.owned.push(n);
    return n;
  }
  wrap(n) {
    const f = () => {
      throw new Error("a cell is read with read, not called");
    };
    return Object.assign(f, { [CELL]: n });
  }
  // Solid's createSignal.
  // `lists`: how the program's lists look; a long one (a looper's tape)
  // goes on a tape now, in main, not at its first edit in an audio block.
  cell(initial, label = "cell", lists) {
    const n = this.node(null, this.plain ? initial : this.plainOf(initial), label), c = this.wrap(n), place = this.made++;
    if (lists?.views && longList(n.value, lists.views)) taped(n, lists);
    cellHolds(void 0, n.value);
    this.order.set(n, place);
    this.onCell?.(c, place);
    this.kept?.push({ cell: c, first: n.value });
    return c;
  }
  // A cell of the runtime's own, not the program's (the platform's sound
  // latency, C260): it has no place among the cells, so nothing sends it
  // to the audio thread or hands it over, and making it moves no place.
  own(initial, label = "own") {
    return this.wrap(this.node(null, initial, label));
  }
  // Solid's createMemo, lazy: nothing runs until the first read.
  formula(compute, label = "formula") {
    if (this.plain) throw new Error("cells kept plainly have no formulas, watchers or each");
    return this.wrap(this.node(compute, void 0, label));
  }
  read(c, at) {
    const n = nodeOf(c);
    if (!n) throw new Error("read needs a cell");
    return this.readNode(n, at);
  }
  // A read whose value the compiler followed (C162): the reader waits on
  // these places of it only (keys as keyOf makes them, with meets' `*/`
  // and `=`), as if it had read each with read at.
  // How lists look, so a whole new value is compared with the old one
  // place by place (`differences`) from the first write, not only once
  // `each` made a view: its readers of places then wake only for theirs.
  // Only for comparing: what's written is looked through for views only
  // once a view was made (plainOf).
  knowLists(lists) {
    this.compared ??= lists;
  }
  readPaths(c, keys, kept2 = []) {
    const n = nodeOf(c);
    if (!n) throw new Error("read needs a cell");
    return this.readNode(n, void 0, keys, kept2);
  }
  readNode(n, at, keys, kept2) {
    this.track(n, at, keys, kept2);
    return n.value;
  }
  // The reader running reads n (at a place, or whole), and n is brought up
  // to date.
  track(n, at, keys, kept2) {
    if (this.plain) return;
    const r = this.current;
    if (r) {
      const first2 = !r.sources.includes(n);
      if (first2) {
        r.sources.push(n);
        n.observers.add(r);
      }
      if ((at || keys) && n.compute === null && (first2 || r.paths?.has(n))) {
        (r.paths ??= /* @__PURE__ */ new Map()).set(n, [...r.paths.get(n) ?? [], ...keys ?? [keyOf2(at)]]);
        if (kept2?.length && (first2 || r.kept?.has(n))) (r.kept ??= /* @__PURE__ */ new Map()).set(n, [...r.kept.get(n) ?? [], ...kept2]);
        else r.kept?.delete(n);
      } else {
        r.paths?.delete(n);
        r.kept?.delete(n);
      }
    }
    if (n.compute && n.state !== CLEAN) {
      if (this.depth >= DEEPEST) throw new Deeper(n);
      this.update(n);
    }
    if (n.error !== void 0) throw n.error;
  }
  // Whether a view (a formula or watcher, or a row it makes) is running
  // outside any handler's event: what it reads of the world, the clock
  // on a frame above all, follows from the page as it is, so a page's log
  // keeps none of it and a replay answers it live (I265).
  inView() {
    return (this.current !== null || this.row !== null) && this.event === null;
  }
  // Look at a cell without becoming its reader (Solid's untrack).
  peek(c) {
    const saved = this.current;
    this.current = null;
    try {
      return this.read(c);
    } finally {
      this.current = saved;
    }
  }
  write(c, v, at, what) {
    const n = nodeOf(c);
    if (!n) throw new Error("write needs a cell");
    if (n.compute) throw new Error("a formula can't be written: write the cells it reads");
    if (this.plain) {
      if (this.journal) {
        const old = n.value;
        this.journal.undo.push(() => {
          cellHolds(n.value, old);
          n.value = old;
        });
      }
      cellHolds(n.value, v);
      n.value = v;
      if (this.onWrite) this.onWrite(this.order.get(n), v);
      return;
    }
    if (at === void 0 && v === n.value) return;
    if (at === void 0) v = this.plainOf(v);
    const lists = this.shape ?? this.compared;
    const looked = at === void 0 && n.value !== void 0 && !!lists;
    const apart = looked ? differences(n.value, v, lists) : null;
    if (apart ? apart.every((p) => !p.sure && this.same(p.a, p.b)) : this.same(n.value, v)) return;
    const was = at === void 0 ? n.value : void 0;
    if (this.journal) {
      const old = n.value;
      this.journal.undo.push(() => this.write(c, old));
    }
    cellHolds(n.value, v);
    n.value = v;
    if (this.onWrite) this.onWrite(this.order.get(n), v);
    this.wake(n, at, what, was, v, looked ? apart : void 0);
  }
  // `apart`: the places where was and v differ, when the write found them.
  wake(n, at, what, was, v, apart) {
    const lists = this.shape ?? this.compared;
    const found = at || apart !== void 0 ? apart : was !== void 0 && lists ? differences(was, v, lists) : null;
    const ats = at ? [at] : found ? found.map((p) => p.at) : null;
    const keys = ats?.map(keyOf2);
    if (what && at && what.kind !== "write") for (const o of n.observers) o.shift?.(what, at);
    const hits = (at2) => (seen) => {
      if (!seen.row) return keyIs(at2, seen.rel);
      const place = placeOf(seen.row);
      if (!place || what && what.kind !== "write" && at2.length < place.length) return false;
      return keyIs(at2, [...place, ...seen.rel]);
    };
    for (const o of n.observers) {
      if (o.edits) {
        if (what && o.edits.length < 32) o.edits.push(what);
        else o.edits = null;
      }
      const ps = keys === void 0 ? void 0 : o.paths?.get(n);
      if (!ps || keys.some((key) => ps.some((p) => meets(p, key))) || ats.some((at2) => o.views?.get(n)?.some(hits(at2)))) {
        this.mark(o, DIRTY);
        if (o.rowOf && !o.rowOf.disposed) this.mark(o.rowOf, DIRTY);
      } else if (was !== void 0 && lists && o.kept?.has(n) && !this.patched(o, o.kept.get(n), ats, keys, was, v, lists)) this.mark(o, DIRTY);
    }
    if (!this.batching) this.flush();
  }
  // An edit at a place in a cell's value (L98): change(part) put there,
  // only that path copied, the readers of other places left asleep. The
  // readers of every place inside it wake too, so an insert, remove or move
  // in a list wakes the readers of its items, whose positions it shifts.
  // `what` says which edit it is, for each; a plain write at the place
  // when not given.
  edit(c, at, change2, lists, what = { at, kind: "write" }) {
    const n = nodeOf(c);
    if (!n) throw new Error("an edit needs a cell");
    if (n.compute) throw new Error("a formula can't be written: write the cells it reads");
    const top = at[0];
    if (what.kind === "write" && top && "item" in top) return this.editTape(n, top.item, at, change2, lists, what);
    const old = n.value;
    if (at.some((s) => "key" in s)) {
      at = resolved(old, at, lists);
      what = { ...what, at };
    }
    const next = changeAt(old, at, (part) => {
      const v = change2(part);
      return v === void 0 || this.plain ? v : this.plainOf(v);
    }, lists);
    if (next !== old) this.write(c, next, at, what);
  }
  editTape(n, i, at, change2, lists, what) {
    const t = taped(n, lists);
    if (!(i >= 0 && i < t.items.length)) return;
    const was = t.items[i], part = changeAt(was, at.slice(1), (x) => {
      const v = change2(x);
      return v === void 0 || this.plain ? v : this.plainOf(v);
    }, lists);
    if (part === was || at.length === 1 && this.same(was, part)) return;
    if (this.journal) this.journal.undo.push(() => {
      const u = tapeOf(n);
      if (u) {
        setItem(u, i, was);
        u.list = void 0;
      } else this.edit(this.wrap(n), [{ item: i }], () => was, lists);
    });
    setItem(t, i, part);
    t.list = void 0;
    if (this.onWrite) this.onWrite(this.order.get(n), part, [{ item: i }]);
    if (!this.plain) this.wake(n, at, what, void 0, part);
  }
  // What's at item i of the list at `base` in a cell's value: readAt
  // there. A tape's item read outside any reader makes no steps (C273: a
  // looper reads its tape each sample).
  readItem(c, base, i, lists) {
    const n = nodeOf(c), t = n && base.length === 0 ? tapeOf(n) : void 0;
    if (t && (this.plain || this.current === null) && !n.compute && n.error === void 0) return t.items[i];
    return this.readAt(c, [...base, { item: i }], lists);
  }
  // Item i of the list at `base` in a cell's value written: edit there.
  // On a tape no reader or journal waits on, in place with no path made
  // (C273).
  writeItem(c, base, i, v, lists) {
    const n = nodeOf(c);
    if (n && base.length === 0 && !n.compute && !this.journal && n.observers.size === 0) {
      const t = taped(n, lists);
      if (!(i >= 0 && i < t.items.length)) return;
      const part = this.plain ? v : this.plainOf(v);
      if (this.same(t.items[i], part)) return;
      setItem(t, i, part);
      t.list = void 0;
      if (this.onWrite) this.onWrite(this.order.get(n), part, [{ item: i }]);
      if (!this.plain && !this.batching) this.flush();
      return;
    }
    this.edit(c, [...base, { item: i }], () => v, lists);
  }
  // Items from..from+count of the list a cell holds, without reading it
  // whole (what the audio thread sends the page of a tape it wrote).
  itemsAt(c, from, count, lists) {
    const n = nodeOf(c);
    if (!n) throw new Error("itemsAt needs a cell");
    return Array.from(taped(n, lists).items.slice(from, from + count));
  }
  // The items of the list a cell holds while it's on a tape, else null:
  // what a page sends a sound of a tape, without making the list.
  tapeItems(c) {
    const n = nodeOf(c), t = n && tapeOf(n);
    return t ? t.items : null;
  }
  // Items written at from, from, from + 1, … of the list a cell holds, in
  // place: one wake for all of them.
  writeItems(c, from, xs, lists) {
    const n = nodeOf(c);
    if (!n) throw new Error("writeItems needs a cell");
    const t = taped(n, lists), end = Math.min(t.items.length, from + xs.length);
    if (from < 0 || from >= end) return;
    for (let i = from; i < end; i++) setItem(t, i, xs[i - from]);
    t.list = void 0;
    if (this.onWrite) for (let i = from; i < end; i++) this.onWrite(this.order.get(n), t.items[i], [{ item: i }]);
    if (this.plain) return;
    this.batching++;
    try {
      for (let i = from; i < end; i++) this.wake(n, [{ item: i }], { at: [{ item: i }], kind: "write" }, void 0, t.items[i]);
    } finally {
      this.batching--;
    }
    if (!this.batching) this.flush();
  }
  // What's at a place in a cell's value, read as a reader of that place
  // only; undefined when there's no such item.
  readAt(c, at, lists) {
    const n = nodeOf(c), top = at[0], t = n && tapeOf(n);
    if (n && t && top && "item" in top) {
      this.track(n, at);
      const x = t.items[top.item];
      return x === void 0 ? void 0 : partAt(x, at.slice(1), lists);
    }
    if (at.some((s) => "key" in s)) at = resolved(this.peek(c), at, lists);
    return partAt(this.read(c, at), at, lists);
  }
  // The reader of a place read through a view: the formula or watcher
  // running, else the row each is making.
  seen(n, seen) {
    const r = this.current ?? this.row;
    if (!r) return;
    if (!r.sources.includes(n)) {
      r.sources.push(n);
      n.observers.add(r);
      (r.paths ??= /* @__PURE__ */ new Map()).set(n, []);
    } else if (!r.paths?.has(n)) return;
    const vs = r.views ??= /* @__PURE__ */ new Map();
    const all = vs.get(n);
    if (all) all.push(seen);
    else vs.set(n, [seen]);
  }
  // A view of what's at `rel` (from the row's item when row is given) in
  // n's value. A record's fields and a list's items read through it are
  // views again; anything else read is a place the reader waits on.
  view(n, row, rel, lists) {
    const shape = lists.views;
    const steps = () => {
      const place = row ? placeOf(row) : [];
      return place && [...place, ...rel];
    };
    let last;
    const now = () => {
      const at = steps(), v = at ? partAt(n.value, at, lists) : void 0;
      if (v !== void 0) last = v;
      return last;
    };
    const part = (inner, v) => {
      const b = shape.bools, d = v;
      if (b && typeof v === "object" && v !== null && (d.tag === b.t || d.tag === b.f) && d.fields.length === 0) {
        this.seen(n, { row, rel: inner });
        return d.tag === b.t;
      }
      if (typeof v === "object" && v !== null) return this.view(n, row, inner, lists);
      this.seen(n, { row, rel: inner });
      return v;
    };
    now();
    let made;
    if (shape.isList(last)) {
      let held2, xs = [];
      const items2 = () => {
        const l = now();
        if (l !== held2) {
          held2 = l;
          xs = lists.from(l);
        }
        return xs;
      };
      const from = (o) => {
        const fields = new Proxy([], {
          get: (t, k) => {
            if (k === "length") return o < items2().length ? 2 : 0;
            if (k === "0") return part([...rel, { item: o }], items2()[o]);
            if (k === "1") return from(o + 1);
            return Reflect.get(t, k);
          }
        });
        const v = new Proxy({ tag: "", fields }, {
          get: (t, k) => {
            if (k === "tag") {
              this.seen(n, { row, rel });
              return o < items2().length ? shape.cons : shape.nil;
            }
            if (k === "fields") return fields;
            return Reflect.get(t, k);
          }
        });
        VIEWS.set(v, () => lists.to(items2().slice(o)));
        if (o === 0) LIST_AT.set(v, { n, row, rel });
        return v;
      };
      made = from(0);
    } else {
      const fields = new Proxy([], {
        get: (t, k) => {
          const d = now();
          if (k === "length") return d.fields.length;
          if (typeof k === "string" && /^\d+$/.test(k)) return part([...rel, { field: Number(k) }], d.fields[Number(k)]);
          return Reflect.get(t, k);
        }
      });
      made = new Proxy({ tag: "", fields }, {
        get: (t, k) => {
          if (k === "tag") {
            this.seen(n, { row, rel });
            return now().tag;
          }
          if (k === "fields") return fields;
          return Reflect.get(t, k);
        }
      });
      VIEWS.set(made, now);
    }
    this.shape = lists;
    return made;
  }
  // v with every view in it replaced by what it shows now.
  plainOf(v) {
    const lists = this.shape;
    if (!lists) return v;
    const out = (x) => {
      if (typeof x !== "object" || x === null || PLAIN.has(x)) return x;
      const seen = VIEWS.get(x);
      if (seen) return seen();
      if (lists.views.isList(x)) {
        const xs = lists.from(x), ys = xs.map(out);
        if (ys.some((y, i) => y !== xs[i])) return lists.to(ys);
      } else {
        const d = x, fields = d.fields.map(out);
        if (fields.some((f, i) => f !== d.fields[i])) return { tag: d.tag, fields };
      }
      PLAIN.add(x);
      return x;
    };
    return out(v);
  }
  // Solid's createEffect: run now, and again whenever a cell it read
  // changes. Watchers are how the outside world (a page) observes cells.
  watch(run, label = "watcher") {
    if (this.plain) throw new Error("cells kept plainly have no formulas, watchers or each");
    const n = this.node(() => {
      run();
      return void 0;
    }, void 0, label, true);
    this.update(n);
    return n;
  }
  // Several writes, then the watchers run once.
  batch(f) {
    this.batching++;
    try {
      return f();
    } finally {
      if (--this.batching === 0) this.flush();
    }
  }
  // A batch that may be taken back: when f throws an error `back` accepts,
  // every cell it wrote has its old value again, what it wrote elsewhere
  // is undone (undo), and what can't be undone (later: a printed line) never
  // happens. A page runs an event handler so: one that fetched what hasn't
  // come is abandoned and runs again when the reply lands, and an
  // abandoned run leaves nothing behind, as a path a search abandons
  // doesn't (EFFECTS-REVIEW-2026-10-24 §1.1, BACKLOG L52). Software
  // transactional memory's retry, in one thread (Harris, Marlow, Peyton
  // Jones and Herlihy, 2005).
  journal = null;
  attempt(f, back) {
    if (this.journal) return f();
    const j = this.journal = { undo: [], later: [] };
    this.batching++;
    try {
      const v = f();
      this.journal = null;
      for (const g of j.later) g();
      return v;
    } catch (e) {
      this.journal = null;
      if (back(e)) for (const g of j.undo.reverse()) g();
      else for (const g of j.later) g();
      if (e instanceof Pending && e.hold) this.batching++;
      throw e;
    } finally {
      this.journal = null;
      if (--this.batching === 0) this.flush();
    }
  }
  // A held wait's run has ended (C61 c′): the page shows what it did.
  release() {
    if (--this.batching === 0) this.flush();
  }
  // Undone if the attempt this runs in is taken back.
  undo(g) {
    this.journal?.undo.push(g);
  }
  // Now, or when the attempt this runs in is kept.
  later(g) {
    if (this.journal) this.journal.later.push(g);
    else g();
  }
  // A list mapped item by item, as a formula: an item that's still there
  // (equal to one from the last time) keeps what f made of it, and only new
  // items are mapped. f runs untracked, in an owner of its own per item, so
  // what it makes (cells, a page's watchers) lives as long as the item.
  // This is Solid's mapArray, which its <For> is built on. `list` turns the
  // language's lists into arrays and back.
  each(items2, f, list2, label = "each") {
    if (this.plain) throw new Error("cells kept plainly have no formulas, watchers or each");
    return this.mapRows(nodeOf(items2), null, f, list2, label);
  }
  // `each` over a list inside a cell's value (each of): a row's item's
  // steps, say, handed to it as a view. Its rows follow the edits of that
  // list as each's follow the cell's, and it reads only that list, so a
  // step added makes one row and leaves the item's own row as it was.
  // Over a plain list, the list mapped once.
  eachOf(items2, f, list2, label = "each of") {
    if (this.plain) throw new Error("cells kept plainly have no formulas, watchers or each");
    const at = typeof items2 === "object" && items2 !== null ? LIST_AT.get(items2) : void 0;
    if (at && at.n.compute === null && !at.n.disposed) return this.mapRows(at.n, at, f, list2, label);
    return this.mapRows(this.node(null, this.plainOf(items2), label), null, f, list2, label);
  }
  // each's rows over the list in `source`: its whole value, or the list
  // at `base` in it.
  mapRows(source, base, f, list2, label) {
    if (!source) throw new Error("each needs a cell");
    let rows = [];
    const path = () => {
      if (!base) return [];
      const place = base.row ? placeOf(base.row) : [];
      return place && [...place, ...base.rel];
    };
    const up = base ? path : void 0;
    const viewing = !!list2.views && source.compute === null;
    const row = (item, i, made) => {
      const root = { value: void 0, state: CLEAN, compute: null, sources: [], observers: /* @__PURE__ */ new Set(), watcher: false, owned: [], label: `${label} row`, runs: 0, disposed: false, rowOf: cell };
      made.push(root);
      const spot = { i, up };
      const [current, owner, reading] = [this.current, this.owner, this.row];
      this.current = null;
      this.owner = root;
      this.row = viewing ? root : null;
      let value;
      const given = () => {
        if (!viewing) return item;
        if (typeof item === "object" && item !== null) return this.view(source, spot, [], list2);
        this.seen(source, { row: spot, rel: [] });
        return item;
      };
      try {
        value = f(given());
      } finally {
        this.current = current;
        this.owner = owner;
        this.row = reading;
      }
      if (typeof value === "object" && value !== null) KEPT.set(value, root);
      this.rowsMade++;
      return { item, value, root, spot };
    };
    const follow = (all, xs, made) => {
      const next = [...rows], gone = [], here = path();
      if (!here) return null;
      const edits = [];
      for (const e of all) {
        if (!keyIs(here, e.at) && !keyIs(e.at, here)) continue;
        if (e.at.length < here.length) return null;
        edits.push({ ...e, at: e.at.slice(here.length) });
      }
      for (const e of edits) {
        if (e.at.length === 0 && e.kind === "insert") next.splice(Math.min(e.i, next.length), 0, null);
        else if (e.at.length === 0 && e.kind === "remove") gone.push(...next.splice(e.i, 1).filter(Boolean));
        else if (e.at.length === 0 && e.kind === "move") next.splice(e.to, 0, next.splice(e.from, 1)[0]);
        else if (e.at.length > 0 && "item" in e.at[0]) {
          const i = e.at[0].item;
          if (next[i] && viewing && next[i].root.state === CLEAN) continue;
          if (next[i]) gone.push(next[i]);
          next[i] = null;
        } else return null;
      }
      if (next.length !== xs.length) return null;
      const kept2 = [];
      for (let i = 0; i < next.length; i++) {
        if (!next[i]) next[i] = row(xs[i], i, made);
        else if (next[i].item !== xs[i]) kept2.push(i);
      }
      for (const i of kept2) next[i].item = xs[i];
      return { rows: next, gone };
    };
    const cell = this.node(() => {
      const old = [...rows], made = [];
      const edits = cell.edits;
      cell.edits = [];
      let gone;
      try {
        const here = path();
        if (base) this.seen(source, { row: base.row, rel: base.rel });
        const xs = here ? list2.from(partAt(base ? source.value : this.readNode(source), here, list2) ?? list2.to([])) : [];
        const followed = edits && edits.length && rows.length ? follow(edits, xs, made) : null;
        if (followed) {
          rows = followed.rows;
          gone = followed.gone;
        } else {
          let k = 0;
          while (k < old.length && k < xs.length && old[k].item === xs[k]) k++;
          const rest = old.slice(k);
          rows = old.slice(0, k);
          for (let at = k; at < xs.length; at++) {
            const item = xs[at];
            let i = rest.findIndex((r) => r.item === item);
            if (i < 0) i = rest.findIndex((r) => this.same(r.item, item));
            rows.push(i >= 0 ? rest.splice(i, 1)[0] : row(item, at, made));
          }
          gone = rest;
        }
        rows.forEach((r, i) => {
          r.spot.i = i;
        });
      } catch (e) {
        made.forEach((r) => this.dispose(r));
        rows = old;
        cell.edits = null;
        throw e;
      }
      gone.forEach((r) => {
        r.spot.i = -1;
        this.dispose(r.root);
      });
      return list2.to(rows.map((r) => r.value));
    }, void 0, label);
    cell.edits = null;
    if (viewing) cell.shift = (what, at) => {
      const here = path();
      if (here && here.length === at.length && keyIs(here, at)) for (const r of rows) r.spot.i = shifted(r.spot.i, what);
    };
    cell.onDispose = () => rows.forEach((r) => this.dispose(r.root));
    return this.wrap(cell);
  }
  // Run with `owner` as the owner of what's made (a kept row drawn again).
  under(owner, run) {
    const saved = this.owner;
    this.owner = owner;
    try {
      return run();
    } finally {
      this.owner = saved;
    }
  }
  dispose(n) {
    const also = n.onDispose;
    n.onDispose = void 0;
    also?.();
    n.disposed = true;
    for (const s of n.sources) s.observers.delete(n);
    n.sources = [];
    n.paths = void 0;
    n.views = void 0;
    n.owned.forEach((o) => this.dispose(o));
    n.owned = [];
  }
  // n is out of date (state), and what reads it may be: the readers in the
  // order a walk down from n meets them, with a stack of its own (I408).
  mark(n, state) {
    if (n.state >= state) return;
    if (n.state === CLEAN && n.watcher) this.queue.push(n);
    n.state = state;
    if (!n.observers.size) return;
    const walk = [n.observers.values()];
    while (walk.length) {
      const next = walk[walk.length - 1].next();
      if (next.done) {
        walk.pop();
        continue;
      }
      const o = next.value;
      if (o.state >= CHECK) continue;
      if (o.state === CLEAN && o.watcher) this.queue.push(o);
      o.state = CHECK;
      if (o.observers.size) walk.push(o.observers.values());
    }
  }
  flush() {
    while (this.queue.length) {
      const n = this.queue.shift();
      if (!n.disposed) this.around(() => this.update(n));
    }
    cellsQuiet();
  }
  // Bring a formula or watcher up to date: a "check" one asks its sources
  // first, and recomputes only if one of them really changed.
  // Outside any formula's run, a read that went deeper than DEEPEST comes
  // back here (Deeper): the formula it names is brought up to date, then
  // the one before it again, down to n.
  update(n) {
    const event = this.event;
    this.event = null;
    try {
      if (this.depth > 0) {
        this.updating(n);
        return;
      }
      const todo = [n];
      while (todo.length) {
        const top = todo[todo.length - 1];
        try {
          this.updating(top);
        } catch (e) {
          if (e instanceof Deeper) {
            if (todo.includes(e.node)) throw new RangeError("a formula reads itself");
            todo.push(e.node);
            continue;
          }
          if (top === n || e instanceof Pending) throw e;
        }
        todo.pop();
      }
    } finally {
      this.event = event;
    }
  }
  // A "check" one asks its sources first, in order, until one of them
  // really changed, each source's own sources before it: a walk with a
  // stack of its own (I408), as Reactively's later versions do.
  updating(root) {
    if (root.state !== CHECK) {
      this.updated(root);
      return;
    }
    const walk = [{ n: root, i: 0 }];
    while (walk.length) {
      const top = walk[walk.length - 1], n = top.n;
      let deeper = null;
      while (n.state === CHECK && top.i < n.sources.length) {
        const s = n.sources[top.i++];
        if (!s.compute || s.state === CLEAN) continue;
        if (s.state === CHECK) {
          deeper = s;
          break;
        }
        try {
          this.updated(s);
        } catch (e) {
          if (e instanceof Deeper) throw e;
          n.state = DIRTY;
        }
      }
      if (deeper) {
        walk.push({ n: deeper, i: 0 });
        continue;
      }
      walk.pop();
      if (n === root) {
        this.updated(n);
        return;
      }
      try {
        this.updated(n);
      } catch (e) {
        if (e instanceof Deeper) throw e;
        walk[walk.length - 1].n.state = DIRTY;
      }
    }
  }
  // n's sources are up to date, or it is dirty: it runs again if dirty.
  updated(n) {
    if (n.state === DIRTY) {
      const stopped = n.error !== void 0;
      try {
        this.recompute(n);
        if (stopped) {
          n.error = void 0;
          for (const o of n.observers) o.state = DIRTY;
        }
      } catch (e) {
        if (e instanceof Pending || e instanceof Deeper) throw e;
        n.error = e;
        n.state = CLEAN;
        throw e;
      }
    }
    n.state = CLEAN;
  }
  // A change inside places a formula's answer holds as they were (kept),
  // outside what it looked at: each such part put into its last answer
  // where the old one was, found by identity, and its readers woken, as
  // if it had run again (C162c). An answer that doesn't hold the old part
  // stays as it is: what it looked at didn't change, so it would leave the
  // part out again. False when that can't be done: it hasn't an answer
  // now, the part isn't an object (a number is found by value, not by
  // identity), or the same part was at more than one place (then which
  // one it held can't be told).
  patched(o, kept2, ats, keys, was, v, lists) {
    if (o.state !== CLEAN || o.error !== void 0 || o.watcher || o.value === void 0) return false;
    let answer = o.value;
    for (let k = 0; k < ats.length; k++) {
      const n = kept2.map((p) => inside(p, keys[k])).find((x) => x >= 0);
      if (n === void 0) continue;
      const at = ats[k].slice(0, n), old = partOf(was, at, lists), now = partOf(v, at, lists);
      if (old === void 0 || now === void 0 || typeof old !== "object" || old === null) return false;
      if (at.length && "item" in at[at.length - 1]) {
        const up = partOf(was, at.slice(0, -1), lists);
        if (up === void 0 || timesIn(up, old, lists) !== 1) return false;
      }
      answer = replaced(answer, old, now, lists, 0);
    }
    if (answer === o.value) return true;
    o.value = answer;
    for (const r of o.observers) this.mark(r, DIRTY);
    return true;
  }
  recompute(n) {
    for (const s of n.sources) s.observers.delete(n);
    n.sources = [];
    n.paths = void 0;
    n.kept = void 0;
    n.views = void 0;
    n.owned.forEach((o) => this.dispose(o));
    n.owned = [];
    const [current, owner] = [this.current, this.owner];
    this.current = n;
    this.owner = n;
    let v;
    this.depth++;
    try {
      v = n.compute();
    } finally {
      this.current = current;
      this.owner = owner;
      this.depth--;
    }
    n.runs++;
    this.runs++;
    this.onRun?.(n);
    const first2 = n.runs === 1;
    if (first2) {
      n.value = v;
      return;
    }
    const lists = this.shape ?? this.compared;
    const grown = lists ? inserted(n.value, v, lists) : null;
    if (grown && !grown.length) return;
    if (grown || !this.same(n.value, v)) {
      n.value = v;
      for (const o of n.observers) {
        o.state = DIRTY;
        if (o.edits) {
          if (grown && o.edits.length + grown.length <= 32) o.edits.push(...grown);
          else o.edits = null;
        }
      }
    }
  }
};
var NOT = Symbol("not carried");

// src/lang/std-run.ts
var show2 = (x) => floatText(x);
var int$add = add;
var int$show = show;
var table$empty = () => new Table(/* @__PURE__ */ new Map(), true);
var table$put = (t, key, v) => {
  const h = held(key);
  return change(t, h, true, h === key ? v : new Keyed(key, v));
};
var table$remove = (t, key) => change(t, held(key), false);
var table$has = (t, key) => ({ tag: t.m.has(held(key)) ? TRUE : FALSE, fields: [] });
var table$size = (t) => t.m.size;
var table$entries = (t) => t.listed ??= numberEntries(t.m) ?? listOf([...t.m].map(([k, v]) => [keyOf(k, v), valueOf(v)]).sort(([a], [b]) => keyOrder(a, b)).map(([a, b]) => ({ tag: PAIR_V, fields: [a, b] })));
var table$keys = (t) => t.keyed ??= numberKeys(t.m) ?? listOf([...t.m].map(([k, v]) => keyOf(k, v)).sort(keyOrder));
var hashset$items = (t) => t.listed ??= listOf([...t.m].map(([k, v]) => keyOf(k, v)).sort(keyOrder));

// src/lang/network.ts
var RESPONSE_V = "std.response.response";
var CONS3 = "std.list.cons";
var NIL3 = "std.list.nil";
var PAIR_V2 = "std.tuple2.tuple";
var items = (l) => {
  const out = [];
  for (let c = l; c.tag === CONS3; c = c.fields[1]) out.push(c.fields[0]);
  return out;
};
var list = (xs) => xs.reduceRight((t, h) => ({ tag: CONS3, fields: [h, t] }), { tag: NIL3, fields: [] });
function plainRequest(v) {
  const [method, url, headers, body] = v.fields;
  return { method, url, headers: items(headers).map((p) => p.fields), body: plainBytes(body) };
}
function responseValue(r) {
  return { tag: RESPONSE_V, fields: [r.status, list(r.headers.map(([k, x]) => ({ tag: PAIR_V2, fields: [k, x] }))), bytesValue(r.body)] };
}
var requestKey = (r) => JSON.stringify([r.method.toUpperCase(), r.url, r.headers, base64Of(r.body)]);
function base64Of(b) {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}
function bytesOfBase64(t) {
  const s = atob(t);
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

// src/lang/run-values.ts
var unit = { tag: UNIT_V, fields: [] };
var toList = (xs) => xs.reduceRight((tail, x) => ({ tag: CONS, fields: [x, tail] }), { tag: NIL, fields: [] });
function fromList(v) {
  if (v instanceof ItemsList) return v.items();
  const out = [];
  for (let d = v; d.tag === CONS; d = d.fields[1]) out.push(d.fields[0]);
  return out;
}
var LISTS = { from: fromList, to: toList };
var LIST_VIEWS = { cons: CONS, nil: NIL, isList: (v) => typeof v === "object" && (v.tag === CONS || v.tag === NIL) };
var LIST_SHAPE = { ...LISTS, views: LIST_VIEWS };
var ARRAY_LISTS = { from: (v) => Array.from(itemsIn(v)), to: (xs) => arrayOf(xs) };
var LIST_SHAPE_BOOLS = { ...LISTS, views: { ...LIST_VIEWS, bools: { t: TRUE, f: FALSE } } };
function cellOps(cells, call, listsHere = LIST_SHAPE) {
  const noValue = (f) => {
    try {
      return f();
    } catch (e) {
      if (e instanceof NoValue) return void 0;
      throw e;
    }
  };
  return {
    [CELL_OPS.cell]: (v) => cells.cell(v, "cell", listsHere),
    [CELL_OPS.formula]: (f) => cells.formula(() => call(f)),
    [CELL_OPS.each]: (items2, f) => cells.each(items2, (x) => call(f, x), listsHere),
    [CELL_OPS.eachArray]: (items2, f) => cells.each(items2, (x) => call(f, x), ARRAY_LISTS),
    [CELL_OPS.eachOf]: (items2, f) => cells.eachOf(items2, (x) => call(f, x), listsHere),
    // A formula that gave no value (it ran out of `with fuel`) is a read
    // with no answer; it is computed again at the next read.
    [CELL_OPS.read]: (c) => noValue(() => cells.read(c)),
    [CELL_OPS.write]: (c, v) => (cells.write(c, v), unit),
    [CELL_OPS.itemPath]: (p, i) => itemPathOf(p, Number(i)),
    [CELL_OPS.thenPath]: (p, q) => pathValue([...stepsOf(p), ...stepsOf(q)]),
    [CELL_OPS.keyPath]: (p, by, k) => pathValue([...stepsOf(p), { key: k, by: stepsOf(by) }]),
    [CELL_OPS.readAt]: (c, p) => noValue(() => cells.readAt(c, stepsOf(p), LISTS)),
    [CELL_OPS.writeAt]: (c, p, v) => (cells.edit(c, stepsOf(p), () => v, LISTS), unit),
    // Read at and write at an item path given its parts (C273).
    [ITEM_OPS.readItem]: (c, p, i) => noValue(() => cells.readItem(c, stepsOf(p), Number(i), LISTS)),
    [ITEM_OPS.writeItem]: (c, p, i, v) => (cells.writeItem(c, stepsOf(p), Number(i), v, LISTS), unit),
    [CELL_OPS.changed]: (v, p, x) => changeAt(v, stepsOf(p), () => x, LISTS),
    [CELL_OPS.insertAt]: (c, p, i, v) => (cells.edit(c, stepsOf(p), (l) => toList(listEdits.insert(fromList(l), Number(i), v)), LISTS, { at: stepsOf(p), kind: "insert", i: Number(i) }), unit),
    [CELL_OPS.removeAt]: (c, p, i) => (cells.edit(c, stepsOf(p), (l) => {
      const xs = listEdits.remove(fromList(l), Number(i));
      return xs && toList(xs);
    }, LISTS, { at: stepsOf(p), kind: "remove", i: Number(i) }), unit),
    [CELL_OPS.moveAt]: (c, p, a, b) => (cells.edit(c, stepsOf(p), (l) => {
      const xs = listEdits.move(fromList(l), Number(a), Number(b));
      return xs && toList(xs);
    }, LISTS, { at: stepsOf(p), kind: "move", from: Number(a), to: Number(b) }), unit)
  };
}
var sameNumber = (a, b) => a === b;
function equal(a, b, same = sameNumber) {
  const todo = [[a, b]];
  for (let p; p = todo.pop(); ) {
    const [x, y] = p;
    if (typeof x === "number" && typeof y === "number") {
      if (!same(x, y)) return false;
      continue;
    }
    if (typeof x !== "object" || typeof y !== "object") {
      if (x !== y) return false;
      continue;
    }
    if (x === y) continue;
    if (x.onGpu || y.onGpu) return false;
    if (x instanceof Table || y instanceof Table) {
      if (!(x instanceof Table && y instanceof Table)) return false;
      const xs = [...x.m], ym = y.m;
      if (xs.length !== ym.size) return false;
      for (const [k, v] of xs) {
        if (!ym.has(k)) return false;
        todo.push([v, ym.get(k)]);
      }
      continue;
    }
    if (!("fields" in x) || !("fields" in y)) {
      const u = x, w = y;
      if (!("n" in u && "n" in w) || u.n !== w.n) return false;
      for (const k in u) {
        if (k === "n") continue;
        const p2 = u[k], q = w[k];
        if (!q || p2.length !== q.length) return false;
        for (let i = 0; i < p2.length; i++) todo.push([p2[i], q[i]]);
      }
      continue;
    }
    if (x.tag !== y.tag) return false;
    if (x instanceof ArrayView && y instanceof ArrayView && x.n !== y.n) return false;
    for (let i = x.fields.length - 1; i >= 0; i--) todo.push([x.fields[i], y.fields[i]]);
  }
  return true;
}
var overflowed = () => {
  throw new Aborted("the answer is too big for a Float64 (overflow)");
};
var META = Symbol("node");
var page = null;
var spendStep = () => {
  if (page && (--page.left < 0 || (page.left & 1023) === 0 && page.over?.())) throw new OutOfSteps();
};
var fileInfoValue = (x) => ({ tag: FILE_INFO_V, fields: [{ tag: FILE_KIND_V[x.kind], fields: [] }, x.size, { tag: INSTANT_V, fields: [x.modified] }] });
var Aborted = class extends Error {
  reason;
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
};
function noAnswer(op, args) {
  const [a, b] = args;
  return op === "div" && b === 0 ? "x / 0 has no answer" : op === "mod" && b === 0 ? "x mod 0 has no answer" : op === "sqrt" && a < 0 ? "the square root of a negative number has no answer" : op === "log" && a <= 0 ? "the log of 0 or less has no answer" : op === "pow" && a === 0 && b < 0 ? "0 to a negative power has no answer" : op === "pow" && a < 0 && !Number.isInteger(b) ? "a negative number to a fractional power has no answer" : null;
}
function finiteFloat(op, r, args) {
  if (!args.every((x) => typeof x === "number")) throw new Aborted("a Float64 operation was given something that isn't a Float64");
  if (Number.isFinite(r)) return args.every((x) => x - x === 0) ? [r] : overflowed();
  if (args.every((x) => x - x === 0) && noAnswer(op, args)) return [];
  return [r];
}

// src/lang/hosts.ts
var FOREIGN_VIEW = Symbol.for("ters.foreign view");
var Border = class extends Error {
};
var describe = (s) => s.k === "view" ? "a view" : s.k === "list" ? `a list of ${describe(s.of)}` : s.k === "record" ? "a record" : { int: "a whole number", float: "a finite number", text: "a text", bool: "true or false", unit: "nothing", any: "a value" }[s.k];
function inward(s, x, where) {
  const wrong = () => {
    throw new Border(`${where} gave ${JSON.stringify(x) ?? String(x)}, not ${describe(s)}`);
  };
  switch (s.k) {
    case "int":
      if (typeof x === "bigint") return norm(x);
      if (typeof x === "number" && Number.isInteger(x) && isInt(x)) return x;
      if (typeof x === "number" && Number.isSafeInteger(x)) return norm(BigInt(x));
      return wrong();
    // A Float64 is finite (L125f): NaN and ±∞ from the host are refused here.
    case "float":
      return typeof x === "number" && Number.isFinite(x) ? x : wrong();
    case "text":
      return typeof x === "string" ? x : wrong();
    case "bool":
      return typeof x === "boolean" ? { tag: x ? TRUE : FALSE, fields: [] } : wrong();
    case "unit":
      return x === void 0 || x === null ? { tag: UNIT_V, fields: [] } : wrong();
    case "list": {
      if (!Array.isArray(x)) return wrong();
      return x.reduceRight((tail, y, i) => ({ tag: CONS, fields: [inward(s.of, y, `${where}[${i}]`), tail] }), { tag: NIL, fields: [] });
    }
    case "record": {
      if (typeof x !== "object" || x === null) return wrong();
      return { tag: s.variant, fields: s.fields.map(([n, f]) => inward(f, x[n], `${where}.${n}`)) };
    }
    // A view of the host's own (L235): what the platform draws (a DOM
    // element on the web), placed on the page as an element `ters-view`
    // that carries it, so the program can hold it, put it among others and
    // even look at it, and html.ts mounts the host's own in its place.
    case "view":
      if (typeof x !== "object" || x === null) return wrong();
      return Object.assign({ tag: HTML_V.element, fields: ["ters-view", { tag: NIL, fields: [] }, { tag: NIL, fields: [] }] }, { [FOREIGN_VIEW]: x });
    case "any":
      throw new Border(`${where}: this type can't come from a host yet`);
  }
}
function outward(s, v) {
  switch (s.k) {
    case "bool":
      return v.tag === TRUE;
    case "unit":
      return void 0;
    case "list": {
      const out = [];
      let c = v;
      while (c.tag === CONS) {
        out.push(outward(s.of, c.fields[0]));
        c = c.fields[1];
      }
      return out;
    }
    case "record":
      return Object.fromEntries(s.fields.map(([n, f], i) => [n, outward(f, v.fields[i])]));
    default:
      return v;
  }
}
function answerByShapes(h, hosts, op, args) {
  const f = hosts[op];
  if (typeof f !== "function") throw new Error(`hosts/js.js has no answer for ${h.name} (${op})`);
  const ins = h.ins.map((s, i) => outward(s, args[i]));
  let x;
  try {
    x = f(...ins);
  } catch (e) {
    throw new Error(`the host's ${h.name} failed: ${e.message ?? e}`);
  }
  if (x instanceof Promise) throw new Error(`the host's ${h.name} answered later (a promise); answering later is L59's, so a host answers at once for now`);
  try {
    return inward(h.out, x, `the host's ${h.name}`);
  } catch (e) {
    if (e instanceof Border) throw new Error(e.message);
    throw e;
  }
}

// src/lang/timers.ts
function worldTimers(abort) {
  const deadlines = [];
  const polls = [];
  const answers = [];
  const answer = (k) => {
    if (answers[k]) return answers[k];
    const r = polls[k]?.();
    if (r === void 0) return abort(`no ticket ${-k - 1} from this world`);
    if (r && "error" in r) return abort(r.error);
    return answers[k] = r;
  };
  const fetchOf = (t) => t.tag === TICKET_V.ticket && Number(t.fields[0]) < 0 ? -Number(t.fields[0]) - 1 : null;
  const items2 = (t) => {
    const ts = [];
    for (let c = t.fields[0]; c.tag === CONS; c = c.fields[1]) ts.push(c.fields[0]);
    if (!ts.length) abort("any of no tickets is never ready");
    return ts;
  };
  const ready = (t, now) => {
    const f = fetchOf(t);
    if (f !== null) return answer(f) ? -Infinity : Infinity;
    if (t.tag === TICKET_V.ticket) {
      const d = deadlines[Number(t.fields[0])];
      return d === void 0 ? abort(`no ticket ${String(t.fields[0])} from this world`) : d;
    }
    if (t.tag === TICKET_V.timer) return now + t.fields[0];
    if (t.tag === TICKET_V.at) return t.fields[0];
    return Math.min(...items2(t).map((x) => ready(x, now)));
  };
  return {
    start(now, ms) {
      deadlines.push(now + ms);
      return { tag: TICKET_V.ticket, fields: [deadlines.length - 1] };
    },
    fetch(poll) {
      polls.push(poll);
      return { tag: TICKET_V.ticket, fields: [-polls.length] };
    },
    pending(t) {
      const f = fetchOf(t);
      if (f !== null) return !answer(f);
      return t.tag === TICKET_V.firstReady && items2(t).some((x) => this.pending(x));
    },
    value(t) {
      const f = fetchOf(t);
      return f === null ? void 0 : answer(f)?.text;
    },
    when(t, now) {
      if (t.tag !== TICKET_V.firstReady) return { at: ready(t, now) };
      const at = items2(t).map((x) => ready(x, now)), first2 = at.indexOf(Math.min(...at));
      return { at: at[first2], first: first2 };
    }
  };
}

// src/lang/random.ts
function seededGenerator(seed) {
  let z = Math.floor(seed) >>> 0;
  const mix = () => {
    z = z + 2654435769 >>> 0;
    let x = z;
    x = Math.imul(x ^ x >>> 16, 2246822507);
    x = Math.imul(x ^ x >>> 13, 3266489909);
    return (x ^ x >>> 16) >>> 0;
  };
  let a = mix(), b = mix(), c = mix(), d = mix();
  const rotl = (x, k) => x << k | x >>> 32 - k;
  const word = () => {
    const r = Math.imul(rotl(Math.imul(b, 5), 7), 9) >>> 0;
    const t = b << 9;
    c ^= a;
    d ^= b;
    b ^= c;
    a ^= d;
    c ^= t;
    d = rotl(d, 11);
    return r;
  };
  return { next: () => ((word() >>> 5) * 67108864 + (word() >>> 6)) / 9007199254740992, state: () => [a, b, c, d], set: (s) => {
    [a, b, c, d] = s;
  } };
}
var pool = new Uint32Array(4096);
var left = 0;
function worldRandom() {
  if (left < 2) {
    crypto.getRandomValues(pool);
    left = pool.length;
  }
  left -= 2;
  return ((pool[left] >>> 5) * 67108864 + (pool[left + 1] >>> 6)) / 9007199254740992;
}

// ../compiler/src/bake-header.ts
var BAKE_VERSION = 1;
var BAKE_MAGIC = "TERSBAKE";
function bakedAnswer(file, key) {
  const keyBytes = new TextEncoder().encode(key);
  if (file.length < 20 + keyBytes.length) return null;
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (new TextDecoder().decode(file.subarray(0, 8)) !== BAKE_MAGIC || v.getUint32(8, true) !== BAKE_VERSION || v.getUint32(12, true) !== keyBytes.length) return null;
  for (let i = 0; i < keyBytes.length; i++) if (file[16 + i] !== keyBytes[i]) return null;
  const n = v.getUint32(16 + keyBytes.length, true), at = 20 + keyBytes.length;
  return file.length === at + n ? file.subarray(at, at + n) : null;
}

// ../compiler/src/stops.ts
var STOPS = [
  "x / 0 has no answer",
  "x mod 0 has no answer",
  "the square root of a negative number has no answer",
  "the log of 0 or less has no answer",
  "0 to a negative power has no answer",
  "a negative number to a fractional power has no answer",
  "the answer is too big for a Float64 (overflow)"
];
var SITES = 16;
var reasonOf = (code) => STOPS[code % SITES];

// library/near.ts
function neighbourLists(ps, reach, side = reach) {
  if (!(reach > 0) || reach === Infinity || !(side > 0) || side === Infinity) return null;
  const n = ps.length, r2 = reach * reach, dims = n ? ps[0].length : 0, rings = Math.max(1, Math.ceil(reach / side));
  if (n && !dims || dims > 3 || r2 === Infinity || (2 * rings + 1) ** dims > 15625 || ps.some((p) => p.length !== dims)) return null;
  const cell = side * (1 + 2 ** -20), K = new Int32Array(n * dims), X = new Float64Array(n * dims);
  for (let i = 0; i < n; i++) {
    const a = ps[i];
    for (let p = 0; p < dims; p++) {
      const x = a[p], c = Math.floor(x / cell);
      X[i * dims + p] = x;
      if (!Number.isFinite(c) || Math.abs(c) > 2 ** 30) return null;
      K[i * dims + p] = c;
    }
  }
  let size = 1;
  while (size < 2 * n) size *= 2;
  const mask = size - 1;
  const hash = (a, b, c) => {
    let h = Math.imul(a, 2654435761) + Math.imul(b, 2246822519) + Math.imul(c, 3266489917) | 0;
    h = Math.imul(h ^ h >>> 15, 739982445);
    return (h ^ h >>> 12) & mask;
  };
  const at = (i, p) => p < dims ? K[i * dims + p] : 0;
  const bucket = new Int32Array(n), start = new Int32Array(size + 1), order = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const b = hash(at(i, 0), at(i, 1), at(i, 2));
    bucket[i] = b;
    start[b + 1]++;
  }
  for (let b = 0; b < size; b++) start[b + 1] += start[b];
  const fill = start.slice(0, size);
  for (let i = 0; i < n; i++) order[fill[bucket[i]]++] = i;
  const near = (i, j) => {
    const a = i * dims, b = j * dims;
    let s = (X[a] - X[b]) * (X[a] - X[b]);
    for (let p = 1; p < dims; p++) s = s + (X[a + p] - X[b + p]) * (X[a + p] - X[b + p]);
    return !(r2 < s);
  };
  const span = 2 * rings + 1, count = span ** dims, around = new Int32Array(count * 3);
  for (let o = 0; o < count; o++) for (let p = 0, r = o; p < dims; p++, r = Math.floor(r / span)) around[o * 3 + p] = r % span - rings;
  const lists = [], found = new Int32Array(Math.max(1, n));
  for (let i = 0; i < n; i++) {
    const x = at(i, 0), y = at(i, 1), z = at(i, 2);
    let m = 0;
    for (let o = 0; o < count; o++) {
      const qx = x + around[o * 3], qy = y + around[o * 3 + 1], qz = z + around[o * 3 + 2], b = hash(qx, qy, qz);
      for (let k = start[b], end = start[b + 1]; k < end; k++) {
        const j = order[k];
        if (j === i || at(j, 0) !== qx || at(j, 1) !== qy || at(j, 2) !== qz) continue;
        if (near(i, j)) found[m++] = j;
      }
    }
    if (m > 16) found.subarray(0, m).sort();
    else for (let a = 1; a < m; a++) {
      const v = found[a];
      let b = a - 1;
      while (b >= 0 && found[b] > v) {
        found[b + 1] = found[b];
        b--;
      }
      found[b + 1] = v;
    }
    const list2 = new Array(m);
    for (let a = 0; a < m; a++) list2[a] = found[a];
    lists.push(list2);
  }
  return lists;
}
function neighbourListsByTree(ps, reach) {
  if (!(reach > 0) || reach === Infinity) return null;
  const n = ps.length, r2 = reach * reach, dims = n ? ps[0].length : 0, far = reach * (1 + 2 ** -20);
  if (n && !dims || r2 === Infinity || ps.some((p) => p.length !== dims || p.some((x) => !Number.isFinite(x)))) return null;
  const order = Array.from({ length: n }, (_, i) => i);
  const build = (lo, hi, depth) => {
    const min = Array(dims).fill(Infinity), max = Array(dims).fill(-Infinity);
    for (let i = lo; i < hi; i++) for (let p = 0; p < dims; p++) {
      const x = ps[order[i]][p];
      if (x < min[p]) min[p] = x;
      if (x > max[p]) max[p] = x;
    }
    if (hi - lo <= 8) return { lo, hi, min, max };
    const axis = depth % dims, mid = lo + hi >> 1;
    const part = order.slice(lo, hi).sort((a, b) => ps[a][axis] - ps[b][axis]);
    for (let i = lo; i < hi; i++) order[i] = part[i - lo];
    return { lo, hi, min, max, left: build(lo, mid, depth + 1), right: build(mid, hi, depth + 1) };
  };
  const root = n ? build(0, n, 0) : void 0;
  const near = (a, b) => {
    let s = (a[0] - b[0]) * (a[0] - b[0]);
    for (let p = 1; p < dims; p++) s = s + (a[p] - b[p]) * (a[p] - b[p]);
    return !(r2 < s);
  };
  const lists = [];
  for (let i = 0; i < n; i++) {
    const a = ps[i], found = [], stack = root ? [root] : [];
    while (stack.length) {
      const t = stack.pop();
      let out = false;
      for (let p = 0; p < dims && !out; p++) out = t.min[p] - a[p] > far || a[p] - t.max[p] > far;
      if (out) continue;
      if (t.left) {
        stack.push(t.left, t.right);
        continue;
      }
      for (let k = t.lo; k < t.hi; k++) {
        const j = order[k];
        if (j !== i && near(a, ps[j])) found.push(j);
      }
    }
    lists.push(found.sort((x, y) => x - y));
  }
  return lists;
}
function neighboursFound(ps, reach, side) {
  return side === "k-d tree" ? neighbourListsByTree(ps, reach) : neighbourLists(ps, reach, side ?? reach) ?? neighbourListsByTree(ps, reach);
}

// ../compiler/src/core-rt.ts
var wholeList = (xs) => new ItemsList(xs, 0);
var BUILTINS = { one: {}, many: {} };
var useBuiltins = (one, many) => {
  Object.assign(BUILTINS.one, one);
  Object.assign(BUILTINS.many, many);
};
var Unsupported = class extends Error {
};
var Stopped = class extends Error {
  node;
  def;
  defName;
  constructor(why, at, name) {
    super(why);
    if (at) {
      this.node = at.node;
      this.def = at.def;
      if (at.name) this.defName = at.name;
    } else if (name) this.defName = name;
  }
};
var Aborted2 = class {
  reason;
  esc;
  constructor(reason, esc) {
    this.reason = reason;
    this.esc = esc;
  }
};
var FAIL = { fail: true };
var OUT = { out: true };
var BRANCHES;
var branched = () => {
  if (!BRANCHES) throw new Unsupported("running side by side, which this page or module wasn't made with");
  return BRANCHES;
};
var BAKED_VIEWS = /* @__PURE__ */ new WeakMap();
function bakedWord(b, p, n, read) {
  let s = BAKED_VIEWS.get(b);
  if (!s) {
    const l = b.fields[0];
    const u = l instanceof ItemsList && l.b instanceof Uint8Array ? { u: l.b, at: l.i } : { u: plainBytes(b), at: 0 };
    s = { v: new DataView(u.u.buffer, u.u.byteOffset, u.u.byteLength), at: u.at };
    BAKED_VIEWS.set(b, s);
  }
  const q = Number(p), i = s.at + q;
  if (!Number.isInteger(q)) return 0;
  if (i >= s.at && i + n <= s.v.byteLength) return read(s.v, i);
  for (let j = 0; j < n; j++) BAKED_EDGE.setUint8(j, i + j >= s.at && i + j < s.v.byteLength ? s.v.getUint8(i + j) : 0);
  return read(BAKED_EDGE, 0);
}
var BAKED_EDGE = new DataView(new ArrayBuffer(8));
var big2 = (x) => BigInt(x);
var ROWS = /* @__PURE__ */ new WeakMap();
var rowsOf = (c, m, row) => {
  const was = ROWS.get(c), n = c.n;
  if (was && was.n === n && was.cols.every((b, i) => {
    const a = c[`c${i}`];
    for (let k = 0; k < n; k++) if (!Object.is(a[k], b[k])) return false;
    return true;
  })) return was.v;
  const items2 = new Array(n);
  for (let k = 0; k < n; k++) items2[k] = row(c, k);
  const v = arrayOf(items2);
  ROWS.set(c, { n, cols: Array.from({ length: m }, (_, i) => Array.prototype.slice.call(c[`c${i}`], 0, n)), v });
  return v;
};
var utf8;
var UTF8 = { encode: (t) => (utf8 ??= new TextEncoder()).encode(t) };
var decoder;
var lastText;
var lastBytes;
var lastAscii = false;
var known = (t) => {
  if (t !== lastText) {
    lastText = t;
    lastAscii = !/[^\x00-\x7f]/.test(t);
    lastBytes = void 0;
  }
};
var ascii = (t) => (known(t), lastAscii);
var utf8Of = (t) => (known(t), lastBytes ??= UTF8.encode(t));
var rangeCount = (x) => {
  const n = x > 0 ? Math.floor(x) : 0;
  if (n >= 2 ** 26) throw new RangeError("out of memory");
  return n;
};
var OWN = {
  "int.equal": (a, b) => a === b,
  "int.less": (a, b) => a < b,
  "text.equal": (a, b) => a === b,
  "text.less": (a, b) => less(a, b),
  "text.quoted": (t) => JSON.stringify(t),
  // Rounded down, no answer thrown for infinity or NaN (C270).
  "int.wholePart": (x) => {
    if (!Number.isFinite(x)) throw FAIL;
    return floorOf(x);
  },
  // Small Ints as numbers, exactly (I375: larder's fractions went through
  // BigInt for every size, 3x): a remainder of two safe integers is exact,
  // and so is a difference that divides, and so the quotient; past them,
  // or by 0, BigInt as before.
  "int.exact": (a, b) => typeof a === "number" && typeof b === "number" && b !== 0 ? (a - a % b) / b + 0 : norm(big2(a) / big2(b)),
  "int.gcd": (a, b) => {
    if (typeof a === "number" && typeof b === "number") {
      let x2 = Math.abs(a), y2 = Math.abs(b);
      while (y2) {
        const t = x2 % y2;
        x2 = y2;
        y2 = t;
      }
      return x2;
    }
    let x = big2(a) < 0n ? -big2(a) : big2(a), y = big2(b) < 0n ? -big2(b) : big2(b);
    while (y) [x, y] = [y, x % y];
    return norm(x);
  },
  // run.ts's, which the evaluator has outside std.ts.
  // Each position where part starts, a list (find's answers, scalar.ts).
  "text.positions": (t, p) => wholeList(find(t, p).map((i) => (madeItem(Number(i)), i))),
  "number.range": (n) => wholeList(Array.from({ length: Math.max(0, n) }, (_, i) => (madeItem(i), i))),
  // A choice over number.range's items as one Float64 (range-choices.ts).
  "range.of": (x) => rangeCount(x) * 2 ** 26,
  "text.size": (t) => ascii(t) ? t.length : utf8Of(t).length,
  "text.bytes": (t, a, b) => ascii(t) ? t.slice(a, b) : (decoder ??= new TextDecoder()).decode(utf8Of(t).subarray(a, b)),
  // Where the character that ends at byte i (> 0) starts.
  // An item by its place, read in the buffer (C30 s2: an array's fold
  // reads each item so, where wrapping the place as a BigInt for std's
  // array.at was an eighth of chapters' run).
  // `item at` read in the buffer too, with no answer thrown, not a list
  // of answers made for each read (C93: machine's registers and memory).
  "array.at": (a, k) => {
    const v = arrayView(a), i = Number(k);
    if (!(Number.isInteger(i) && i >= 0 && i < v.n)) throw FAIL;
    return v.buf.items[v.start + i];
  },
  // The first item, read in place (C196: an array's match reads it once
  // an item), not a list of its answers.
  "array.first": (a) => {
    const v = arrayView(a);
    if (v.n === 0) throw FAIL;
    return v.buf.items[v.start];
  },
  // An array of a written list, from its items (core-js.ts writtenArrays):
  // as `array of` makes it, a byte a slot where 16 or more are bytes.
  // `array of range(n)` of Ints with no list between (C228).
  "array.range": (n) => rangeArray(Number(n)),
  "array.ofItems": (...xs) => xs.length >= 16 ? arrayOfItems(wholeList(xs)) : arrayOf(xs),
  // `array of(append(items of a, items of b))` (core-js.ts writtenArrays,
  // C324): the two arrays' items copied into one, made as `array of`
  // makes it.
  "array.concat": (a, b) => {
    const x = arrayView(a), y = arrayView(b), xs = new Array(x.n + y.n), A = x.buf.items, B = y.buf.items;
    for (let i = 0; i < x.n; i++) xs[i] = A[x.start + i];
    for (let i = 0; i < y.n; i++) xs[x.n + i] = B[y.start + i];
    return xs.length >= 16 ? arrayOfItems(new ItemsList(xs, 0)) : arrayOf(xs);
  },
  // contracted's one pair of axes at Float64 (core-js.ts stridedProducts,
  // C351a): result item i·nb + j the sum over count of xs from a starts[i]
  // and ys from b starts[j], a stride apart, added in order from 0 as the
  // definition adds it; 0 where a walk leaves its array. Two rows by four
  // columns at once, so each item read serves four sums.
  "array.stridedProducts": (x0, y0, a0, b0, sa0, sb0, n0) => {
    const x = arrayView(x0), y = arrayView(y0), av = arrayView(a0), bv = arrayView(b0), X = x.buf.items, Y = y.buf.items;
    const xs = x.start, ys = y.start, sa = Number(sa0), sb = Number(sb0), count = Number(n0), na = av.n, nb = bv.n;
    const inX = (p) => count <= 0 || p >= 0 && p < x.n && p + (count - 1) * sa >= 0 && p + (count - 1) * sa < x.n;
    const inY = (p) => count <= 0 || p >= 0 && p < y.n && p + (count - 1) * sb >= 0 && p + (count - 1) * sb < y.n;
    const A = av.buf.items, B = bv.buf.items, as = new Array(na), bs = new Array(nb + 4).fill(0), aok = new Array(na), bok = new Array(nb + 4).fill(false);
    for (let i = 0; i < na; i++) {
      as[i] = Number(A[av.start + i]);
      aok[i] = inX(as[i]);
    }
    for (let j = 0; j < nb; j++) {
      bs[j] = Number(B[bv.start + j]);
      bok[j] = inY(bs[j]);
    }
    const out = new Array(na * nb).fill(0);
    const one = (a, b) => {
      let s = 0;
      for (let k = 0; k < count; k++, a += sa, b += sb) s = s + X[xs + a] * Y[ys + b];
      return s;
    };
    for (let i = 0; i < na; i += 2) {
      const two = i + 1 < na, ok0 = aok[i], ok1 = two && aok[i + 1], o0 = i * nb, o1 = o0 + nb;
      let j = 0;
      if (ok0 && ok1) for (; j + 4 <= nb && bok[j] && bok[j + 1] && bok[j + 2] && bok[j + 3]; j += 4) {
        let s00 = 0, s01 = 0, s02 = 0, s03 = 0, s10 = 0, s11 = 0, s12 = 0, s13 = 0;
        let p = xs + as[i], q = xs + as[i + 1], c0 = ys + bs[j], c1 = ys + bs[j + 1], c2 = ys + bs[j + 2], c3 = ys + bs[j + 3];
        for (let k = 0; k < count; k++, p += sa, q += sa, c0 += sb, c1 += sb, c2 += sb, c3 += sb) {
          const u = X[p], v = X[q], e0 = Y[c0], e1 = Y[c1], e2 = Y[c2], e3 = Y[c3];
          s00 = s00 + u * e0;
          s01 = s01 + u * e1;
          s02 = s02 + u * e2;
          s03 = s03 + u * e3;
          s10 = s10 + v * e0;
          s11 = s11 + v * e1;
          s12 = s12 + v * e2;
          s13 = s13 + v * e3;
        }
        out[o0 + j] = s00;
        out[o0 + j + 1] = s01;
        out[o0 + j + 2] = s02;
        out[o0 + j + 3] = s03;
        out[o1 + j] = s10;
        out[o1 + j + 1] = s11;
        out[o1 + j + 2] = s12;
        out[o1 + j + 3] = s13;
      }
      for (; j < nb; j++) {
        out[o0 + j] = ok0 && bok[j] ? one(as[i], bs[j]) : 0;
        if (two) out[o1 + j] = ok1 && bok[j] ? one(as[i + 1], bs[j]) : 0;
      }
    }
    return arrayOf(out);
  },
  // The same at Dual over columns (C351b): c0 the values, c1 the slopes;
  // a product's slope by the product rule, its two terms added first, as
  // the numbers module's · does, then added to the sum's.
  "array.stridedProductsDual": (x, y, a0, b0, sa0, sb0, n0) => {
    const av = arrayView(a0), bv = arrayView(b0), X = x.c0, DX = x.c1, Y = y.c0, DY = y.c1;
    const sa = Number(sa0), sb = Number(sb0), count = Number(n0), na = av.n, nb = bv.n;
    const inX = (p) => count <= 0 || p >= 0 && p < x.n && p + (count - 1) * sa >= 0 && p + (count - 1) * sa < x.n;
    const inY = (p) => count <= 0 || p >= 0 && p < y.n && p + (count - 1) * sb >= 0 && p + (count - 1) * sb < y.n;
    const A = av.buf.items, B = bv.buf.items, as = new Array(na), bs = new Array(nb + 4).fill(0), aok = new Array(na), bok = new Array(nb + 4).fill(false);
    for (let i = 0; i < na; i++) {
      as[i] = Number(A[av.start + i]);
      aok[i] = inX(as[i]);
    }
    for (let j = 0; j < nb; j++) {
      bs[j] = Number(B[bv.start + j]);
      bok[j] = inY(bs[j]);
    }
    const n = na * nb, o = new Float64Array(Math.max(8, n)), d = new Float64Array(Math.max(8, n));
    const one = (a, b, at) => {
      let s = 0, t = 0;
      for (let k = 0; k < count; k++, a += sa, b += sb) {
        const u = X[a], du = DX[a], v = Y[b], dv = DY[b];
        s = s + u * v;
        t = t + (u * dv + du * v);
      }
      o[at] = s;
      d[at] = t;
    };
    for (let i = 0; i < na; i += 2) {
      const two = i + 1 < na, ok0 = aok[i], ok1 = two && aok[i + 1], o0 = i * nb, o1 = o0 + nb;
      let j = 0;
      if (ok0 && ok1) for (; j + 4 <= nb && bok[j] && bok[j + 1] && bok[j + 2] && bok[j + 3]; j += 4) {
        let s00 = 0, s01 = 0, s02 = 0, s03 = 0, s10 = 0, s11 = 0, s12 = 0, s13 = 0;
        let t00 = 0, t01 = 0, t02 = 0, t03 = 0, t10 = 0, t11 = 0, t12 = 0, t13 = 0;
        let p = as[i], q = as[i + 1], c0 = bs[j], c1 = bs[j + 1], c2 = bs[j + 2], c3 = bs[j + 3];
        for (let k = 0; k < count; k++, p += sa, q += sa, c0 += sb, c1 += sb, c2 += sb, c3 += sb) {
          const u = X[p], du = DX[p], v = X[q], dv = DX[q];
          const e0 = Y[c0], f0 = DY[c0], e1 = Y[c1], f1 = DY[c1], e2 = Y[c2], f2 = DY[c2], e3 = Y[c3], f3 = DY[c3];
          s00 = s00 + u * e0;
          t00 = t00 + (u * f0 + du * e0);
          s01 = s01 + u * e1;
          t01 = t01 + (u * f1 + du * e1);
          s02 = s02 + u * e2;
          t02 = t02 + (u * f2 + du * e2);
          s03 = s03 + u * e3;
          t03 = t03 + (u * f3 + du * e3);
          s10 = s10 + v * e0;
          t10 = t10 + (v * f0 + dv * e0);
          s11 = s11 + v * e1;
          t11 = t11 + (v * f1 + dv * e1);
          s12 = s12 + v * e2;
          t12 = t12 + (v * f2 + dv * e2);
          s13 = s13 + v * e3;
          t13 = t13 + (v * f3 + dv * e3);
        }
        o[o0 + j] = s00;
        o[o0 + j + 1] = s01;
        o[o0 + j + 2] = s02;
        o[o0 + j + 3] = s03;
        d[o0 + j] = t00;
        d[o0 + j + 1] = t01;
        d[o0 + j + 2] = t02;
        d[o0 + j + 3] = t03;
        o[o1 + j] = s10;
        o[o1 + j + 1] = s11;
        o[o1 + j + 2] = s12;
        o[o1 + j + 3] = s13;
        d[o1 + j] = t10;
        d[o1 + j + 1] = t11;
        d[o1 + j + 2] = t12;
        d[o1 + j + 3] = t13;
      }
      for (; j < nb; j++) {
        if (ok0 && bok[j]) one(as[i], bs[j], o0 + j);
        if (two && ok1 && bok[j]) one(as[i + 1], bs[j], o1 + j);
      }
    }
    return { n, c0: o, c1: d };
  },
  "array.get": (a, k) => {
    const v = arrayView(a), i = Number(k);
    if (!(i >= 0 && i < v.n)) throw FAIL;
    return v.buf.items[v.start + i];
  },
  // The array's items from place k on, a view of the same buffer (C30 s2b:
  // the rest an array's fold hands its arm, scalar.ts restAsView).
  "array.from": (a, k) => {
    const v = arrayView(a), i = Number(k);
    if (!(i >= 0 && i <= v.n)) throw FAIL;
    v.ver.shared = true;
    return new ArrayView(v.ver, v.start + i, v.n - i);
  },
  "text.after": (t, i) => {
    if (ascii(t)) return i + 1;
    const b = utf8Of(t);
    do
      i++;
    while (i < b.length && (b[i] & 192) === 128);
    return i;
  },
  "text.before": (t, i) => {
    if (ascii(t)) return i - 1;
    const b = utf8Of(t);
    do
      i--;
    while (i > 0 && (b[i] & 192) === 128);
    return i;
  }
};
var TABLE = /^table\.(\w+)\.t(\d+)(?:\.e(\d+))?$/;
function tableFn(op, t, e) {
  const bool = (v) => v.tag === TRUE;
  if (t.pair) switch (op) {
    case "empty":
      return pairTable;
    case "put":
      return (m, k, v) => pairPut(m, k, v);
    case "remove":
      return (m, k) => pairRemove(m, k);
    case "putOwned":
      return (m, k, v) => pairPutOwned(m, k, v);
    case "removeOwned":
      return (m, k) => pairRemoveOwned(m, k);
    case "has":
      return (m, k) => m.m.has(k);
    case "at":
      return (m, k) => {
        const v = pairRead(m, k, FAIL);
        if (v === FAIL) throw FAIL;
        return v;
      };
    case "atv":
      return (m, k) => pairRead(m, k, FAIL);
  }
  switch (op) {
    case "empty":
      return t.direct ? directTable : () => table$empty();
    case "put":
      return (m, k, v) => table$put(m, k, v);
    case "remove":
      return (m, k) => table$remove(m, k);
    // Where every table has one holder (owned-tables.ts): changed in place.
    case "putOwned":
      return (m, k, v) => tablePutOwned(m, k, v);
    case "removeOwned":
      return (m, k) => tableRemoveOwned(m, k);
    case "has":
      return (m, k) => bool(table$has(m, k));
    case "size":
      return (m) => table$size(m);
    case "at":
      return (m, k) => {
        const v = (t.direct ? directRead : tableRead)(m, k, FAIL);
        if (v === FAIL) throw FAIL;
        return v;
      };
    // The same, no answer given back as FAIL, not thrown: printed where
    // the caller checks it (core-js.ts, C59).
    case "atv":
      return t.direct ? (m, k) => directRead(m, k, FAIL) : (m, k) => tableRead(m, k, FAIL);
    case "entries":
      return t.set ? (m) => hashset$items(m) : t.keys?.[e ?? -1] ? (m) => table$keys(m) : (m) => table$entries(m);
  }
  return () => {
    throw new Unsupported(`table.${op}`);
  };
}
function randFns(r) {
  const rotl = (x, k) => x << k | x >>> 32 - k;
  const mix = (z) => {
    let x = z;
    x = Math.imul(x ^ x >>> 16, 2246822507);
    x = Math.imul(x ^ x >>> 13, 3266489909);
    return (x ^ x >>> 16) >>> 0;
  };
  const word = () => {
    const [a, b] = [r[0], r[1]], out = Math.imul(rotl(Math.imul(b, 5), 7), 9) >>> 0, t = b << 9;
    r[2] ^= a;
    r[3] ^= b;
    r[1] ^= r[2];
    r[0] ^= r[3];
    r[2] ^= t;
    r[3] = rotl(r[3], 11);
    return out;
  };
  return {
    "rand.seed": (seed) => {
      let z = Math.floor(seed) >>> 0;
      for (let i = 0; i < 4; i++) {
        z = z + 2654435769 >>> 0;
        r[i] = mix(z);
      }
      return 0;
    },
    "rand.next": () => ((word() >>> 5) * 67108864 + (word() >>> 6)) / 9007199254740992,
    "rand.s0": () => r[0],
    "rand.s1": () => r[1],
    "rand.s2": () => r[2],
    "rand.s3": () => r[3],
    "rand.unset": () => !(r[0] | r[1] | r[2] | r[3]),
    "rand.restore": (a, b, c, d) => {
      r.set([a, b, c, d]);
      return 0;
    }
  };
}
var nearest = (s, e) => {
  for (let i = s.length - 1; i >= 0; i--) if (s[i].e === e) return i;
  return -1;
};
function handleK(name, handlers) {
  const [, e, at, finTag, how, cs] = name.split(":"), now = new Set((at ?? "").split(",").filter(Boolean).map(Number));
  const ks = new Set((cs ?? "").split(",").filter(Boolean).map(Number)), fk = finTag === "-" ? void 0 : finTag;
  const begun = (cases) => {
    const out = name.endsWith(":out") ? cases.pop() : void 0;
    const fin = fk ? cases.pop() : void 0;
    const box = { v: void 0 };
    const frame = Object.assign(cases, { e, now, ks, out, box: out ? void 0 : box, k: out ?? ((v) => {
      box.v = v;
      return true;
    }) });
    const end = (x) => {
      if (x === FAIL) return out ? FAIL : frame.k(x);
      const i = handlers.lastIndexOf(frame);
      handlers.splice(i, 1);
      try {
        return fk === "finK" ? RUNTIME.ap(fin, x, frame.k) : frame.k(fin ? RUNTIME.ap(fin, x) : x);
      } finally {
        handlers.splice(i, 0, frame);
      }
    };
    end.h = function* (x) {
      const aph = RUNTIME.aph;
      if (out) {
        const i2 = handlers.lastIndexOf(frame);
        if (i2 >= 0) handlers.length = i2;
        if (x === FAIL) return FAIL;
        cutRegion(frame);
        return fk === "finK" ? new TailCall(aph, [fin, x, frame.k]) : new TailCall(aph, [frame.k, fin ? RUNTIME.ap(fin, x) : x]);
      }
      if (x === FAIL) return yield [aph, [frame.k, x]];
      const i = handlers.lastIndexOf(frame);
      handlers.splice(i, 1);
      try {
        return fk === "finK" ? yield [aph, [fin, x, frame.k]] : yield [aph, [frame.k, fin ? RUNTIME.ap(fin, x) : x]];
      } finally {
        handlers.splice(i, 0, frame);
      }
    };
    return { out, box, frame, end };
  };
  const handled = (body, ...cases) => {
    const { out, box, frame, end } = begun(cases);
    const n = handlers.length;
    handlers.push(frame);
    let r;
    try {
      if (how === "d") {
        const v = body();
        r = end(v);
      } else r = body.code(body, end);
    } finally {
      handlers.length = n;
    }
    return out ? r : box.v;
  };
  if (how === "d") return handled;
  return Object.assign(handled, {
    h: function* (body, ...cases) {
      const { out, box, frame, end } = begun(cases);
      const n = handlers.length;
      handlers.push(frame);
      if (out) {
        region(frame, DRIVING ? DRIVING.length - 1 : -1);
        return new TailCall(RUNTIME.aph, [body, end]);
      }
      try {
        yield [RUNTIME.aph, [body, end]];
      } finally {
        handlers.length = n;
      }
      return box.v;
    }
  });
}
function rtFn(name, builtin, tables, rand, cells, code, spend, info, rt2, handlers = [], hostOps) {
  if (name.startsWith("host:")) return hostFn(name, cells);
  if (name.startsWith("path:")) {
    const v = pathValue(name.slice(5) ? name.slice(5).split(",").map((i) => ({ field: Number(i) })) : []);
    return () => v;
  }
  const away = BRANCHES?.rt(name);
  if (away) return away;
  if (name === "neighbours.grid") return (xs, place, reach, fuel, array, arrays, side) => {
    if (typeof reach !== "number" || fuel !== Infinity && fuel !== void 0) throw FAIL;
    const ps = [];
    const take = (x) => {
      const at = place(x);
      const parts = typeof at === "number" ? [at] : at?.fields;
      if (!Array.isArray(parts) || !parts.every((v) => typeof v === "number")) throw FAIL;
      ps.push(parts);
    };
    if (xs instanceof ArrayView) for (let i = 0; i < xs.n; i++) take(xs.buf.items[xs.start + i]);
    else for (let c = xs; c.tag !== NIL; c = c.f1 ?? c.fields[1]) {
      if (c.tag !== CONS) throw FAIL;
      take(c.f0 ?? c.fields[0]);
    }
    const lists = neighboursFound(ps, reach, typeof side === "number" || side === "k-d tree" ? side : void 0);
    if (!lists) throw FAIL;
    const inner = lists.map((l) => arrays ? arrayTaking(l) : toList(l));
    return array ? arrayTaking(inner) : toList(inner);
  };
  if (name === "first.one") return (v) => {
    if (v === FAIL) throw FAIL;
    return v;
  };
  if (name.startsWith("array.replaceOwned.")) return replaceOwned;
  if (name.startsWith("array.pushFrontOwned.")) return pushFrontOwned;
  if (name.startsWith("array.pushOwned.")) return pushOwned;
  if (name.startsWith("handleOps:")) {
    const e = name.split(":")[1];
    const finished = name.endsWith(":fin");
    return (body, ...cases) => {
      const fin = finished ? cases.pop() : void 0;
      const n = handlers.length;
      handlers.push(Object.assign(cases, { e }));
      let v;
      try {
        v = body();
      } finally {
        handlers.length = n;
      }
      return fin && v !== FAIL ? RUNTIME.ap(fin, v) : v;
    };
  }
  if (name.startsWith("one.")) {
    const one2 = handlers.one ??= { ws: [], taken: [], captured: 0 };
    const [kind, e, opS] = name.slice(4).split(":"), op = Number(opS ?? 0), ws = one2.ws;
    const free = () => {
      for (let k = ws.length; k-- > 0; ) if (ws[k].e === e && !ws[k].busy) return k;
      return -1;
    };
    const any = () => {
      for (let k = ws.length; k-- > 0; ) if (ws[k].e === e) return k;
      throw new Error(`no handler of ${e}`);
    };
    const must = (k) => {
      if (k < 0) throw new Error(`no handler of ${e}`);
      return k;
    };
    const take = () => {
      const k = must(free());
      ws[k].busy = true;
      one2.taken.push(k);
      return k;
    };
    const give = () => {
      const k = one2.taken.pop();
      if (k === void 0) throw new Error(`no frame of ${e} taken`);
      ws[k].busy = false;
      return 0;
    };
    const from = (d) => ws.slice(d).map((f) => ({ ...f }));
    const on = (a) => {
      for (const f of a) ws.push({ ...f });
      return 0;
    };
    const above = (d) => {
      for (let k = ws.length; k-- > d; ) if (ws[k].e === e && !ws[k].busy) return k;
      return -1;
    };
    const topMine = () => ws.length > 0 && ws[ws.length - 1].e === e && !ws[ws.length - 1].busy;
    switch (kind) {
      case "hpush":
        return (...cases) => {
          ws.push({ e, busy: false, c: cases });
          return 0;
        };
      case "hpop":
        return () => {
          ws.length--;
          return 0;
        };
      case "handler":
        return () => ws[any()].c[op];
      case "hnear":
        return () => ws[must(free())].c[op];
      case "hhas":
        return () => free() >= 0;
      case "htake":
        return () => ws[take()].c[op];
      case "hrest":
        return () => {
          take();
          return 0;
        };
      case "hgive":
        return give;
      case "hdepth":
        return () => ws.length;
      case "hcut":
        return (d) => {
          ws.length = d;
          return 0;
        };
      case "hdown":
        return (d) => {
          if (d < ws.length) ws.length = d;
          return 0;
        };
      case "hlift":
        return () => {
          if (topMine()) {
            const a = from(ws.length - 1);
            ws.length--;
            return a;
          }
          take();
          return null;
        };
      case "hland":
        return (a) => a === null ? give() : on(a);
      case "hdrop":
        return () => {
          if (topMine()) ws.length--;
          return 0;
        };
      case "hoff":
        return () => {
          const k = any();
          const a = from(k);
          ws.length = k;
          return a;
        };
      case "hfrom":
        return (d) => from(d);
      case "hon":
        return (a) => on(a);
      case "hat":
        return (d) => above(d) >= 0;
      case "hcatch":
        return (d) => {
          const k = must(above(d));
          const c = ws[k].c[0];
          ws.length = k;
          return c;
        };
      case "hcaught":
        return () => one2.captured !== 0;
      // How many times a page's wait has gone on (I850): code running
      // when a count was read has been left if it moved.
      case "resumes":
        return () => resumes;
      case "hcatches":
        return (v) => {
          one2.captured = v + 1;
          return 0;
        };
      case "hclear":
        return (d) => {
          if (one2.captured !== 0 && one2.captured - 1 >= d) one2.captured = 0;
          return 0;
        };
      // An await of a moment outside any together or race: the program
      // sleeps till then (wasm-rt.ts `fpark`).
      case "fpark":
        return (at) => {
          const now = (rt2?.world?.now ?? Date.now)(), ms = at - now;
          if (ms > 0) rt2?.world?.wait?.(ms);
          return 0;
        };
    }
  }
  if (name.startsWith("hpush:")) {
    const e = name.slice(6);
    return (...cases) => {
      handlers.push(Object.assign(cases, { e }));
      return true;
    };
  }
  if (name.startsWith("hpop:")) {
    const e = name.slice(5);
    return () => {
      const i = nearest(handlers, e);
      if (i >= 0) handlers.splice(i, 1);
      return true;
    };
  }
  const restOff = handlers.off ??= [];
  if (name.startsWith("hrest:")) {
    const e = name.slice(6);
    return () => {
      restOff.push(handlers.splice(nearest(handlers, e)));
      return true;
    };
  }
  if (name.startsWith("hgive:")) return () => {
    handlers.push(...restOff.pop() ?? []);
    return true;
  };
  if (name.startsWith("handleK:")) return handleK(name, handlers);
  if (name === "rest.in") return (f) => {
    f.inRest = true;
    return true;
  };
  if (name === "rest.last") return (f) => {
    f.inRest = true;
    cutOut(f, handlers);
    return true;
  };
  if (name === "rest.out") return (f) => {
    f.inRest = false;
    return true;
  };
  if (name.startsWith("seeded.in:")) {
    const e = name.slice(10);
    return () => {
      handlers.push(Object.assign([], { e, seeded: true }));
      return true;
    };
  }
  if (name.startsWith("seeded.out:")) {
    const e = name.slice(11);
    return () => {
      const i = nearest(handlers, e);
      if (i >= 0) handlers.splice(i, 1);
      return true;
    };
  }
  if (name.startsWith("handled:")) {
    const e = name.slice(8);
    return () => {
      const i = nearest(handlers, e);
      return i >= 0 && !handlers[i].seeded;
    };
  }
  if (name.startsWith("perform:")) {
    const [, e, op, bool] = name.split(":");
    const host = hostOps?.[`${e}:${op}`];
    return (...xs) => {
      const i = nearest(handlers, e);
      if (i < 0 && host) {
        let v;
        try {
          v = answerByShapes(host, rt2?.hosts ?? {}, host.op, xs.map(inn));
        } catch (err) {
          throw new Aborted2(err.message, 0);
        }
        return bool ? v.tag === TRUE : v;
      }
      if (i < 0) throw new Error(`nothing handles ${code?.nodes[e] ? e : "the operation"}`);
      const off = handlers.splice(i);
      try {
        return off[0][Number(op)](...xs);
      } finally {
        handlers.push(...off);
      }
    };
  }
  if (/^(derive|solve|solveOne|solveAll):|^exists$/.test(name)) {
    if (!SOLVER) return () => {
      throw new Unsupported(`${name} without core-solve.ts`);
    };
    if (name.startsWith("derive:")) return SOLVER.derive(name.slice(7), code, info, rt2);
    if (name.startsWith("solve:")) return SOLVER.solve(name.slice(6), code, false, spend);
    if (name.startsWith("solveAll:")) return SOLVER.solve(name.slice(9), code, true, spend);
    if (name.startsWith("solveOne:")) {
      const all = SOLVER.solve(name.slice(9), code, true, spend);
      return (...xs) => {
        const l = all(...xs);
        if (l.tag === NIL) throw FAIL;
        return l.fields[0];
      };
    }
    return (f) => {
      if (!code) throw new Unsupported("for some without the program");
      return SOLVER.exists(code, f);
    };
  }
  if (name.startsWith("pick:")) {
    const [, j, how] = name.split(":");
    if (how === "f32") return (xs) => {
      const v = xs[Number(j)];
      return typeof v === "number" ? v : v.fields[0];
    };
    if (how === "deep") {
      const sh = shapesOf(name.split(":")[3])[0];
      return (xs) => turnedBy(xs[Number(j)], toBoolean, sh);
    }
    return (xs) => {
      const v = xs[Number(j)];
      return how ? v === true || v.tag === TRUE : v;
    };
  }
  if (name.startsWith("boolbox:")) {
    const sh = shapesOf(name.slice(8))[0];
    return (x) => turnedBy(x, inn, sh);
  }
  if (name.startsWith("f32box:")) {
    const tag = name.slice(7);
    return (x) => typeof x === "number" ? { tag, fields: [x] } : x;
  }
  const tm = TABLE.exec(name);
  if (tm && tables) return tableFn(tm[1], tables[Number(tm[2])], tm[3] === void 0 ? void 0 : Number(tm[3]));
  if (rand?.[name]) return rand[name];
  const base = name.replace(/\.a\d+$/, "");
  if (OWN[base]) return OWN[base];
  const id = builtin?.[0];
  const one = id ? BUILTINS.one[id] : void 0, many = id ? BUILTINS.many[id] : void 0;
  if (!one && !many) return () => {
    throw new Unsupported(name);
  };
  const out = builtin[1] ? (v) => typeof v === "object" && v !== null && "tag" in v ? v.tag === TRUE : v : (v) => v;
  const conv = base === "array.get" ? (xs) => [xs[0], norm(BigInt(xs[1]))] : (xs) => xs;
  if (one && !builtin[1] && base !== "array.get") return one;
  if (one) return (...xs) => out(one(...conv(xs)));
  return (...xs) => {
    const r = many(...conv(xs));
    if (!r.length) throw FAIL;
    return out(r[0]);
  };
}
function hostFn(name, cells) {
  const [, id, how, shapes] = name.split(":");
  const sh = how === "deep" && shapes ? boolShapesOf(shapes) : void 0;
  const out = how === "bool" ? (v) => v === true || v.tag === TRUE : how === "deep" ? sh ? (v) => turnedBy(v, toBoolean, sh[sh.length - 1]) : (v) => turned(v, toBoolean) : (v) => v;
  const into = how === "deep" ? sh ? (x, i) => turnedBy(x, inn, sh[i] ?? null) : (x) => turned(x, inn) : inn;
  const rows = how === "deep" ? cells?.[`${id}:deep`] : void 0;
  if (rows) return (...xs) => {
    const v = rows(...xs);
    if (v === void 0) throw FAIL;
    return v;
  };
  const cell = cells?.[id];
  if (cell) return (...xs) => {
    const v = cell(...xs.map((x, i) => into(x, i)));
    if (v === void 0) throw FAIL;
    return out(v);
  };
  const one = BUILTINS.one[id], many = BUILTINS.many[id];
  if (one) return (...xs) => out(one(...xs.map(inn)));
  if (many) return (...xs) => {
    const r = many(...xs.map(inn));
    if (!r.length) throw FAIL;
    return out(r[0]);
  };
  return () => {
    throw new Unsupported(name);
  };
}
var asBool = (x) => typeof x === "object" && x !== null ? x : { tag: x ? TRUE : FALSE, fields: [] };
var shapesRead = /* @__PURE__ */ new Map();
var shapesOf = (text) => {
  let sh = shapesRead.get(text);
  if (!sh) shapesRead.set(text, sh = boolShapesOf(text));
  return sh;
};
function boolShapesOf(text) {
  const { n, r } = JSON.parse(decodeURIComponent(text));
  const nodes = n.map((x) => x === "b" ? "b" : "a" in x ? { a: null } : { t: {} });
  const at = (i) => i < 0 ? null : nodes[i];
  n.forEach((x, i) => {
    const y = nodes[i];
    if (x === "b" || y === "b" || y === null) return;
    if ("a" in x) y.a = at(x.a);
    else for (const [v, fs] of Object.entries(x.t)) y.t[v] = fs.map(at);
  });
  return r.map(at);
}
function turnedBy(v, f, s) {
  if (s === null) return v;
  if (s === "b") return f(v);
  if ("a" in s) {
    if (!(v instanceof ArrayView)) return v;
    const items2 = v.buf.items, out = [];
    let changed = false;
    for (let i = 0; i < v.n; i++) {
      const x = items2[v.start + i], y = turnedBy(x, f, s.a);
      out.push(y);
      changed ||= y !== x;
    }
    return changed ? arrayOf(out) : v;
  }
  const data = (x) => typeof x === "object" && x !== null && "tag" in x && Array.isArray(x.fields);
  if (!data(v)) return v;
  const one = (x) => {
    const fs = s.t[x.tag];
    if (!fs) return null;
    const was = x.fields, out = was.map((y, i) => fs[i] ? turnedBy(y, f, fs[i]) : y);
    return out.every((y, i) => y === was[i]) ? null : { tag: x.tag, fields: out };
  };
  if (v.tag === CONS && v.fields.length === 2 && s.t[CONS]?.[1] === s) {
    const cells = [];
    let at = v;
    while (data(at) && at.tag === CONS && at.fields.length === 2) {
      cells.push(at);
      at = at.fields[1];
    }
    const end = data(at) ? one(at) ?? at : at;
    let rest = end, changed = end !== at;
    for (let i = cells.length - 1; i >= 0; i--) {
      const c = cells[i], item = s.t[CONS][0] ? turnedBy(c.fields[0], f, s.t[CONS][0]) : c.fields[0];
      if (!changed && item === c.fields[0]) {
        rest = c;
        continue;
      }
      changed = true;
      rest = { tag: CONS, fields: [item, rest] };
    }
    return rest;
  }
  return one(v) ?? v;
}
var SOLVER;
var inn = (x) => typeof x === "boolean" ? { tag: x ? TRUE : FALSE, fields: [] } : x;
var toBoolean = (x) => x?.tag === TRUE ? true : x?.tag === FALSE ? false : x;
function turned(v, f) {
  if (v instanceof ArrayView) {
    const items2 = v.buf.items, out = [];
    let changed = false;
    for (let i = 0; i < v.n; i++) {
      const x = items2[v.start + i], y = turned(x, f);
      out.push(y);
      changed ||= y !== x;
    }
    return changed ? arrayOf(out) : v;
  }
  const data = (x) => typeof x === "object" && x !== null && "tag" in x && Array.isArray(x.fields);
  const b = f(v);
  if (b !== v || !data(v)) return b;
  if (!(v.tag === CONS && v.fields.length === 2)) {
    const fs = v.fields, out = fs.map((x) => turned(x, f));
    return out.every((x, i) => x === fs[i]) ? v : { tag: v.tag, fields: out };
  }
  let first2, last, at = v;
  for (; ; ) {
    const cons = at.tag === CONS && at.fields.length === 2;
    const copy = { tag: at.tag, fields: cons ? [turned(at.fields[0], f), void 0] : at.fields.map((x) => turned(x, f)) };
    if (last) last.fields[1] = copy;
    else first2 = copy;
    if (!cons) return first2;
    last = copy;
    const next = at.fields[1];
    if (!data(next)) {
      last.fields[1] = next;
      return first2;
    }
    at = next;
  }
}
var LazyCell = class _LazyCell {
  cell;
  it;
  constructor(it) {
    this.it = it;
  }
  get forced() {
    if (!this.cell) {
      const r = this.it.next();
      this.cell = r.done ? { tag: NIL, fields: [] } : { tag: CONS, fields: [r.value, new _LazyCell(this.it)] };
    }
    return this.cell;
  }
  get tag() {
    return this.forced.tag;
  }
  get fields() {
    return this.forced.fields;
  }
};
var lazyList = (it) => new LazyCell(it);
var PLANS;
var planned = (make, all, none, own = false) => {
  if (!PLANS && !own) return () => {
    throw new Unsupported("a written-out solve without plan-rt.js");
  };
  const answers = make(PLANS ?? {});
  const listed = (r) => {
    if (!Array.isArray(r)) return lazyList(r[Symbol.iterator]());
    let l = { tag: NIL, fields: [] };
    for (let i = r.length - 1; i >= 0; i--) l = { tag: CONS, fields: [r[i], l] };
    return l;
  };
  if (all === "one") {
    const { one, no, wrap } = answers;
    if (one) return (...xs) => {
      const r = one(...xs);
      if (r === no) throw FAIL;
      return wrap ? [r] : r;
    };
    return (...xs) => {
      for (const bound of answers(...xs)) return bound;
      throw FAIL;
    };
  }
  return all ? (...xs) => listed(answers(...xs)) : (...xs) => {
    for (const bound of answers(...xs)) return bound;
    throw new Error(none);
  };
};
function cellFns(cells) {
  const call = (back) => (f, ...xs) => {
    try {
      return back(f(...xs));
    } catch (e) {
      if (e === FAIL) throw new NoValue("gave no value");
      throw e;
    }
  };
  const deep = cellOps(cells, call((v) => turned(v, inn)), LIST_SHAPE_BOOLS);
  return { ...cellOps(cells, call(inn)), [`${CELL_OPS.each}:deep`]: deep[CELL_OPS.each], [`${CELL_OPS.eachArray}:deep`]: deep[CELL_OPS.eachArray], [`${CELL_OPS.eachOf}:deep`]: deep[CELL_OPS.eachOf] };
}
var NO_ANSWER = Symbol("no answer");
var FLOATS;
var forwardBuiltin = (id) => {
  const op = id.startsWith("builtin.") ? id.slice(8) : "";
  if (FLOATS && Object.hasOwn(FLOATS, op)) {
    const f = FLOATS[op];
    return (...xs) => {
      const r = f(...xs);
      if (r - r === 0 && xs.every((x) => x - x === 0)) return r;
      for (const v of finiteFloat(op, r, xs)) return v;
      return NO_ANSWER;
    };
  }
  if (id === ARRAY_OPS.first) return (a) => {
    const v = arrayView(a);
    return v.n > 0 ? v.buf.items[v.start] : NO_ANSWER;
  };
  const one = BUILTINS.one[id], many = BUILTINS.many[id];
  if (one) return (...xs) => one(...xs);
  if (many) return (...xs) => {
    const r = many(...xs);
    return r.length ? r[0] : NO_ANSWER;
  };
  return () => {
    throw new Unsupported(id);
  };
};
var moded = (make, forwards, consts, all, none) => {
  const ks = consts.map((c) => c && typeof c === "object" && "$builtin" in c ? BUILTINS.one[c.$builtin] : c);
  const solve = make(NO_ANSWER, equal, { add, sub, neg }, forwards.map(forwardBuiltin), ks);
  if (all === "one" && solve.one) {
    const { one, wrap } = solve;
    return (...xs) => {
      const r = one(...xs.map(inn));
      if (r === NO_ANSWER) throw FAIL;
      return wrap ? [r] : r;
    };
  }
  return planned(() => (...xs) => solve(...xs.map(inn)), all, none, true);
};
var tailArmed = false;
var tailNext = null;
var DEFERRED = Symbol("handed back");
var DRIVING = null;
var region = (frame, at) => {
  const d = DRIVING;
  frame.rgDrive = d;
  frame.rgAt = at;
  frame.rgBelow = d?.[at - 1];
  frame.rgGone = false;
};
var cutRegion = (frame) => {
  const d = DRIVING, at = frame.rgAt;
  if (!d || frame.rgGone || frame.rgDrive !== d || at === void 0 || at < 0 || at >= d.length - 1 || d[at - 1] !== frame.rgBelow) return false;
  d.splice(at, d.length - 1 - at);
  frame.rgGone = true;
  return true;
};
var cutOut = (f, handlers) => {
  const d = DRIVING;
  const at = f.cutAt;
  if (!d || f.moved || f.cutDrive !== d || at === void 0 || at < 0 || d[at] !== f.cutGen || at >= d.length - 1) return false;
  d.splice(at, d.length - 1 - at);
  handlers.length = Math.min(handlers.length, f.cutN);
  return true;
};
var TailCall = class {
  fn;
  xs;
  constructor(fn, xs) {
    this.fn = fn;
    this.xs = xs;
  }
};
var RUNTIME = {
  FAIL,
  OUT,
  Aborted: Aborted2,
  Pending,
  Unsupported,
  planned,
  moded,
  // An array's item read in place (core-js.ts, G3d).
  ArrayView,
  arrayView,
  emptyFor,
  rowsOf,
  // An array of numbers sorted by compare (C355, scalar.ts arraySort):
  // JavaScript's own sort, which is stable, NaN after every other number.
  sortedNumbers: (a) => {
    const v = arrayView(a), xs = v.buf.items.slice(v.start, v.start + v.n);
    return arrayOf(xs.sort((x, y) => x < y ? -1 : x > y ? 1 : x === x ? y === y ? 0 : -1 : y === y ? 1 : 0));
  },
  // A list over one array (Bytes' items, a table's keys), read by position
  // in place (core-js.ts, C321), and a list made one: Bytes made in
  // compiled code hold their items so.
  ItemsList,
  itemsOf: (l) => {
    if (l instanceof ItemsList) return l;
    if (l instanceof ArrayView) return new ItemsList(l.buf.items.slice(l.start, l.start + l.n), 0);
    const xs = [];
    for (let c = l; c.tag === CONS; c = c.f1 ?? c.fields[1]) xs.push(c.f0 ?? c.fields[0]);
    return new ItemsList(xs, 0);
  },
  branchesFrom: ((...a) => branched().branchesFrom(...a)),
  branchWorker: ((...a) => branched().branchWorker(...a)),
  pageBranches: ((...a) => branched().pageBranches(...a)),
  pageGpu: ((...a) => branched().pageGpu(...a)),
  madeOnGpu: ((...a) => branched().madeOnGpu(...a)),
  pageWorker: ((...a) => branched().pageWorker(...a)),
  fail: () => {
    throw FAIL;
  },
  // A step of a definition that may not finish: free, except under a
  // page's budget (run.ts withSteps), where running out is the part's
  // "didn't finish" (C179).
  step: spendStep,
  // A printed partial function says it has no answer by giving FAIL
  // (C137c15), which is cheap; where that answer is used inside an
  // expression, or by the evaluator's runtime, it is thrown, as before.
  // A heap copy's last call, made in its place (TailCall, I751).
  tc: (fn, xs) => new TailCall(fn, xs),
  ck: (v) => {
    if (v === FAIL) throw FAIL;
    return v;
  },
  // Runs a heap copy (core-js.ts, C137c18): each yield names a heap copy
  // to call and its inputs, whose answer (or exception) goes back in where
  // it yielded; the calls waiting are an array, not frames on the stack.
  // runtime.js's $drive, for compiled JS.
  drive: (g) => {
    const stack = [g], was = DRIVING;
    let v, thrown = false;
    DRIVING = stack;
    try {
      for (; ; ) {
        const top = stack[stack.length - 1];
        let r;
        try {
          r = thrown ? top.throw(v) : top.next(v);
        } catch (e) {
          stack.pop();
          if (!stack.length) throw e;
          v = e;
          thrown = true;
          continue;
        }
        thrown = false;
        if (r.done) {
          stack.pop();
          v = r.value;
          if (v instanceof TailCall) {
            stack.push(v.fn(...v.xs));
            v = void 0;
            continue;
          }
          if (!stack.length) return v;
        } else {
          const [fn, xs] = r.value;
          stack.push(fn(...xs));
          v = void 0;
        }
      }
    } finally {
      DRIVING = was;
    }
  },
  // A function value applied: a printed closure's code directly, so its
  // FAIL comes back as a value; any other function (the evaluator's) by
  // calling it, its thrown FAIL taken as the value.
  ap: (f, ...xs) => {
    if (f.code) return f.code(f, ...xs);
    try {
      return f(...xs);
    } catch (e) {
      if (e === FAIL) return FAIL;
      throw e;
    }
  },
  // A closure applied from a heap copy (L72e1d): its code's heap copy, if
  // it has one, run by R.drive; otherwise as R.ap.
  aph: function* (f, ...xs) {
    const h = f.code?.h;
    if (h) return new TailCall(h, [f, ...xs]);
    const g = f.h;
    if (g) return new TailCall(g, xs);
    return RUNTIME.ap(f, ...xs);
  },
  // A wait or an await the world answers, from a heap copy (I505): the
  // world gives its rest the answer last, so that call is handed back
  // here and run on the heap too, and a loop that waits a million times
  // doesn't grow JavaScript's stack. Armed only till the world's own
  // answer (RUNTIME.tailAp); a handler of the program's answering it
  // calls its rest as before.
  wy: function* (w, ...xs) {
    if (w.h) return new TailCall(w.h, xs);
    tailArmed = true;
    let r;
    try {
      r = w(...xs);
    } finally {
      tailArmed = false;
    }
    if (r !== DEFERRED) return r;
    const [k, v] = tailNext;
    tailNext = null;
    return new TailCall(RUNTIME.aph, [k, v]);
  },
  tailAp: (k, v) => {
    if (!tailArmed) return RUNTIME.ap(k, v);
    tailArmed = false;
    tailNext = [k, v];
    return DEFERRED;
  },
  // What a handler of Abort around a wait does with what its body threw
  // (C182): its case, or, for a page's wait, the same once the run is
  // resumed there, inside the handler as the evaluator's machine has it.
  caught: (x, h) => {
    if (x instanceof Pending && x.resume) {
      const go = x.resume;
      x.resume = () => {
        try {
          return go();
        } catch (y) {
          RUNTIME.caught(y, h);
          return [];
        }
      };
    }
    if (x instanceof Pending) throw x;
    return h(x);
  },
  // What comes after an attempt whose body waits (C181, core-js.ts): for
  // a page's wait, run once the run resumed there is done, on what it
  // gave; always thrown on.
  // `spent`: running out of fuel is no answer there too.
  later: (x, after, spent) => {
    if (x instanceof Pending && x.resume) {
      const go = x.resume;
      x.resume = () => {
        let v;
        try {
          v = [...go()][0];
        } catch (y) {
          if (y === FAIL || spent && y === OUT) v = FAIL;
          else RUNTIME.later(y, after, spent);
        }
        return [after(v)];
      };
    }
    throw x;
  },
  // A budget whose code waits (C181, core-js.ts): for a page's wait, the
  // run resumed there goes on with the budget's fuel as it was, `swap`
  // putting it in and the outside's back; running out is no answer.
  fuelLater: (x, inner, swap) => {
    if (x instanceof Pending && x.resume) {
      const go = x.resume;
      x.resume = () => {
        const outer = swap(inner);
        try {
          return go();
        } catch (y) {
          if (y === OUT || y === FAIL) return [FAIL];
          if (y instanceof Pending) RUNTIME.fuelLater(y, swap(outer), swap);
          throw y;
        } finally {
          swap(outer);
        }
      };
    }
    throw x;
  },
  // A module's stop has its definition's name and no ids (core-js.ts moduleTags).
  stop: (i, node, def, name) => {
    throw new Stopped(reasonOf(i), node && def ? { node, def, name } : void 0, name);
  },
  mod: (a, b) => (a % b + b) % b,
  // A remainder by a positive literal k (core-js.ts tried): never none.
  remk: (a, k) => typeof a === "number" ? (a % k + k) % k : remainder(a, k)[0],
  // A remainder by an Int that isn't 0 (core-js.ts tried), no list made.
  remv: (a, b) => {
    if (typeof a === "number" && typeof b === "number") {
      const r = a % b, m = r !== 0 && r < 0 !== b < 0 ? r + b : r;
      return m === 0 ? 0 : m;
    }
    return remainder(a, b)[0];
  },
  // And a quotient so (int.ts quotient, its small case in place).
  quov: (a, b) => {
    if (typeof a === "number" && typeof b === "number") {
      const r = a % b, d = a - (r !== 0 && r < 0 !== b < 0 ? r + b : r);
      if (d < SMALL && d > -SMALL) {
        const q = d / b;
        return q === 0 ? 0 : q;
      }
    }
    return quotient(a, b)[0];
  },
  unsupported: (what) => {
    throw new Unsupported(what);
  },
  int: (s) => norm(BigInt(s)),
  // A data value's case number, for `tag`.
  caseOf: (x, variants) => variants.indexOf(x.tag),
  // A list's cells past those of `was` (memo-calls.ts listMemoFuncs, C354):
  // what `now` has after `was`'s items, when its first items are `was`'s,
  // the same values in the same order; undefined otherwise.
  listAfter: (was, now) => {
    if (was instanceof ArrayView || now instanceof ArrayView) {
      if (!(was instanceof ArrayView && now instanceof ArrayView) || was.ver !== now.ver || was.start !== now.start || now.n < was.n) return void 0;
      return sliceOf(now, was.n, now.n - was.n);
    }
    let p = was, q = now;
    for (; p.tag === CONS; p = p.f1 ?? p.fields[1], q = q.f1 ?? q.fields[1]) {
      if (q.tag !== CONS || (p.f0 ?? p.fields[0]) !== (q.f0 ?? q.fields[0])) return void 0;
    }
    return q;
  },
  // `a` with `b` after it: a's cells made again before b, each as a's are.
  listJoined: (a, b) => {
    if (a instanceof ArrayView && b instanceof ArrayView) {
      let r = a;
      for (const x of itemsIn(b)) r = pushBack(r, x);
      return r;
    }
    const first2 = a;
    if (first2.tag !== CONS) return b;
    if (b.tag !== CONS) return a;
    const items2 = [];
    for (let p = first2; p.tag === CONS; p = p.f1 ?? p.fields[1]) items2.push(p.f0 ?? p.fields[0]);
    const K = Object.prototype.hasOwnProperty.call(first2, "f0") ? first2.constructor : null;
    let out = b;
    for (let i = items2.length - 1; i >= 0; i--) out = K ? new K(items2[i], out) : { tag: CONS, fields: [items2[i], out] };
    return out;
  },
  // A list the memo keeps or gives (C354a): an array as a view of its own,
  // its buffer marked shared, so an owned push or replace by whoever holds
  // one (holders.ts) changes neither the kept one nor its items.
  keptList: (v) => {
    if (!(v instanceof ArrayView)) return v;
    v.ver.shared = true;
    return new ArrayView(v.ver, v.start, v.n);
  },
  // Two closures' captures the same values.
  sameCaps: (a, b) => a.length === b.length && a.every((x, i) => Object.is(x, b[i])),
  // A closure: a function of its inputs, calling its code with itself
  // first, holding what it captured, so the evaluator's runtime (a page,
  // the library) calls it as any function.
  // `src` (C137c13): the lambda it came from and the binders its captures
  // are, or the builtin, as the evaluator's closures carry (run.ts META),
  // so the evaluator's solver can look inside one it is given.
  // `rest` (C40 step 4): its code takes the rest of the run last, as a
  // page handler that waits does; called from outside, the rest keeps
  // the answer, and a wait goes on by it later (core-rt.ts worldFn).
  // `d` (I245): given the closure, its derivative's closure.
  // A capture holding a Bool inside is turned along `turn`'s paths
  // (scalar.ts boolShapes), and only when the evaluator first looks.
  closure: (code, caps, src, rest, d) => {
    const whole = (...xs) => {
      let out = FAIL;
      RUNTIME.ck(code(c, ...xs, (v) => {
        out = v;
        return true;
      }));
      if (out === FAIL) throw FAIL;
      return out;
    };
    const c = rest ? whole : (...xs) => RUNTIME.ck(code(c, ...xs));
    c.caps = caps;
    c.code = code;
    c.d = d;
    if (src && "prim" in src) Object.assign(c, { [META]: src });
    else if (src && !src.turn) Object.assign(c, { [META]: { lambda: src.lambda, env: new Map(src.binders.map((b, j) => [b, src.bools.includes(j) ? { tag: caps[j] ? TRUE : FALSE, fields: [] } : caps[j]])) } });
    else if (src) {
      let env;
      const turn = src.turn;
      Object.assign(c, { [META]: { lambda: src.lambda, get env() {
        const sh = shapesOf(turn);
        return env ??= new Map(src.binders.map((b, j) => [b, src.bools.includes(j) ? { tag: caps[j] ? TRUE : FALSE, fields: [] } : turnedBy(caps[j], asBool, sh[j] ?? null)]));
      } } });
    }
    return c;
  },
  show: show2
};
var resumes = 0;
function worldFn(op, rt2, timers, handlers) {
  if (op.startsWith("handleK:")) return handleK(op, handlers);
  if (op.startsWith("perform:")) {
    const [, e, i_] = op.split(":");
    const world = e === "std.await" ? [worldFn("await", rt2, timers, handlers), worldFn("startTimer", rt2, timers, handlers)] : e === "std.wait" ? [worldFn("wait", rt2, timers, handlers)] : e === "std.time" ? [worldFn("now", rt2, timers, handlers)] : void 0;
    const aside = (off, away) => off.map((f) => {
      const was = f.inRest;
      if (f.abort) {
        f.inRest = away;
        f.moved = true;
      }
      return was;
    });
    const back = (off, was) => off.forEach((f, j) => {
      if (f.abort) f.inRest = was[j];
    });
    const restOf = (k, off, frame, st) => {
      const enter = (kr) => {
        if (st.used) throw new Error("the rest of the operation was resumed a second time: a rest runs once");
        st.used = true;
        const box = frame.box ?? { v: void 0 };
        if (kr) frame.k = kr;
        else if (!frame.box) frame.k = (v) => {
          box.v = v;
          return true;
        };
        const n = handlers.length;
        handlers.push(...off);
        return { box, n, was: aside(off, false) };
      };
      const thrown = (x0, n, kr, box) => {
        let x = x0;
        for (let j = off.length - 1; j >= 0; j--) {
          const h = off[j].abort;
          if (!h) continue;
          handlers.length = n;
          handlers.push(...off.slice(0, j));
          try {
            const r = RUNTIME.caught(x, h);
            if (!kr) st.answered = r;
            return kr ? r : box.v;
          } catch (y2) {
            x = y2;
          }
        }
        throw x;
      };
      const rest = Object.assign((y, kr) => {
        const { box, n, was } = enter(kr);
        frame.rgGone = true;
        try {
          const r = RUNTIME.ap(k, y);
          if (!kr) st.answered = r;
          return kr ? r : box.v;
        } catch (x0) {
          return thrown(x0, n, kr, box);
        } finally {
          handlers.length = n;
          back(off, was);
        }
      }, {
        h: function* (y, kr) {
          const { box, n, was } = enter(kr);
          const last = !!kr && !!frame.out && off.length === 1 && !frame.abort;
          if (DRIVING) region(frame, kr ? DRIVING.length - 1 : DRIVING.length);
          if (last) return new TailCall(RUNTIME.aph, [k, y]);
          try {
            const r = yield [RUNTIME.aph, [k, y]];
            if (!kr) st.answered = r;
            return kr ? r : box.v;
          } catch (x0) {
            return thrown(x0, n, kr, box);
          } finally {
            handlers.length = n;
            back(off, was);
          }
        }
      });
      return rest;
    };
    const taken = (i) => {
      tailArmed = false;
      if (i < 0) throw new Error(`nothing handles ${e}`);
      const off = handlers.splice(i), frame = off[0], st = { used: false, answered: true };
      return { off, frame, kk: frame.k, st, j: Number(i_), c: frame[Number(i_)], was: aside(off, true) };
    };
    const perform = (...xs) => {
      const k = xs.pop(), i = nearest(handlers, e);
      if (i < 0 && world) return e === "std.time" ? RUNTIME.ap(k, world[0]()) : i_ === "0" ? world[0](xs[0], k) : RUNTIME.ap(k, world[1](xs[0]));
      const { off, frame, kk, st, j, c, was } = taken(i), rest = restOf(k, off, frame, st);
      let threw = false;
      try {
        if (frame.now?.has(j)) return frame.ks?.has(j) ? RUNTIME.ap(c, ...xs, (v2) => rest(v2, kk)) : frame.box ? (rest(c(...xs)), st.answered) : rest(c(...xs), kk);
        if (frame.ks?.has(j)) return RUNTIME.ap(c, ...xs, rest, kk);
        const v = c(...xs, rest);
        if (!frame.box) return kk(v);
        frame.box.v = v;
        return st.answered;
      } catch (x) {
        threw = true;
        throw x;
      } finally {
        if (!threw) back(off, was);
        handlers.push(...off);
      }
    };
    perform.h = function* (...xs) {
      const k = xs.pop(), i = nearest(handlers, e), aph = RUNTIME.aph;
      if (i < 0 && world) return e === "std.time" ? new TailCall(aph, [k, world[0]()]) : i_ === "0" ? new TailCall(RUNTIME.wy, [world[0], xs[0], k]) : new TailCall(aph, [k, world[1](xs[0])]);
      const { off, frame, kk, st, j, c, was } = taken(i), rest = restOf(k, off, frame, st);
      if (frame.out && (off.length === 1 || !frame.now?.has(j) && cutRegion(frame))) {
        if (frame.now?.has(j)) return frame.ks?.has(j) ? new TailCall(aph, [c, ...xs, Object.assign((v) => rest(v, kk), { h: (v) => rest.h(v, kk) })]) : new TailCall(rest.h, [c(...xs), kk]);
        if (frame.ks?.has(j)) return new TailCall(aph, [c, ...xs, rest, kk]);
        return new TailCall(aph, [kk, c(...xs, rest)]);
      }
      let threw = false;
      try {
        if (frame.now?.has(j)) {
          if (frame.ks?.has(j)) return yield [aph, [c, ...xs, Object.assign((v3) => rest(v3, kk), { h: (v3) => rest.h(v3, kk) })]];
          const v2 = c(...xs);
          if (frame.box) {
            yield [rest.h, [v2]];
            return st.answered;
          }
          return yield [rest.h, [v2, kk]];
        }
        if (frame.ks?.has(j)) return yield [aph, [c, ...xs, rest, kk]];
        const v = c(...xs, rest);
        if (!frame.box) return yield [aph, [kk, v]];
        frame.box.v = v;
        return st.answered;
      } catch (x) {
        threw = true;
        throw x;
      } finally {
        if (!threw) back(off, was);
        handlers.push(...off);
      }
    };
    return perform;
  }
  const w = (k) => {
    const f = rt2.world?.[k];
    if (!f) return (() => {
      throw new Error(`this runtime can't ${k === "error" ? "write to standard error" : k}`);
    });
    return bordered(rt2.world, k, f);
  };
  const tried = (f) => {
    try {
      return f();
    } catch (e) {
      if (e instanceof Aborted2 || e instanceof Pending) throw e;
      throw new Aborted2(e.message, 0);
    }
  };
  const clock = () => (rt2.world?.now ?? Date.now)();
  const sleep = (ms) => w("wait")(ms);
  const paused = (e, then) => {
    if (e instanceof Pending && e.resume === void 0) {
      let used = false;
      e.resume = () => {
        if (used) throw new Error("a page's run was resumed twice");
        used = true;
        resumes++;
        return [then()];
      };
    }
    throw e;
  };
  const awaited = (t, k) => {
    let now = clock(), at = timers.when(t, now);
    const answer = (a) => {
      const armed = tailArmed;
      tailArmed = false;
      const v = a.first !== void 0 ? t.fields[1](a.first) : t.tag === TICKET_V.timer || t.tag === TICKET_V.at ? t.fields[1] : timers.value(t) ?? unit;
      tailArmed = armed;
      return RUNTIME.tailAp(k, v);
    };
    try {
      while (at.at > now && timers.pending(t)) {
        sleep(Math.min(5, at.at - now));
        now = clock();
        at = timers.when(t, now);
      }
    } catch (e) {
      paused(e, () => awaited(t, k));
    }
    if (at.at > now) {
      const a = at;
      try {
        sleep(at.at - now);
      } catch (e) {
        paused(e, () => answer(a));
      }
    }
    return answer(at);
  };
  switch (op) {
    case "startTimer":
      return (ms) => timers.start(clock(), ms);
    // A map or a search on a page's workers (core-branches.ts).
    case "mapAway":
    case "searchAway":
      return branched().world(op);
    // The world's sleep, as WebAssembly's scheduler waits (TERS_ONE_SCHEDULER).
    case "sleep":
      return (ms) => {
        sleep(ms);
        return unit;
      };
    case "wait":
      return (ms, k) => {
        try {
          sleep(ms);
        } catch (e) {
          paused(e, () => RUNTIME.ap(k, unit));
        }
        return RUNTIME.tailAp(k, unit);
      };
    case "await":
      return (t, k) => awaited(t, k);
    case "randomSeed":
      return () => (rt2.world?.randomSeed ?? (() => Math.floor(Math.random() * 4294967296)))();
    // A stop with a reason (L51c): the program ends, as an overflow's stop.
    case "stopWith":
      return (why) => {
        throw new Stopped(why);
      };
    // The clock the program's hosts/js.js answers in place of the world's
    // (L69d1), checked at the border as the evaluator checks it.
    case "now":
      return () => {
        const host = rt2.hosts?.["std.time.now"];
        if (!host) return (rt2.world?.now ?? Date.now)();
        let v;
        try {
          v = host();
        } catch (e) {
          throw new Aborted2(e.message, 0);
        }
        if (typeof v !== "number" || !Number.isFinite(v)) throw new Aborted2(`the host's now gave ${JSON.stringify(v) ?? String(v)}, not a finite number`, 0);
        return v;
      };
    case "myLocale":
      return () => ({ tag: LOCALE_V, fields: [(rt2.world?.locale ?? hostLocale)()] });
    case "myTimeZone":
      return () => (rt2.world?.timeZone ?? hostZone)();
    case "mySoundLatency":
      return () => rt2.world?.soundLatency?.() ?? 0;
    case "askPermission":
      return (what) => (rt2.world?.askPermission ?? (() => true))(what);
    // An environment variable (L253), as run.ts answers it.
    // A bake's bytes (G16, BAKING.md): the file the build wrote beside the
    // program, which a page carries (G11a), by its key; none where there
    // is none, so the decoder gives its definition's body as written.
    // Behind its header (bake-header.ts): a file of another key or
    // version is none.
    case "bakedBytes":
      return (key) => {
        let b = null;
        try {
          const f = rt2.world?.readBytes?.(`baked/${key}.bin`);
          b = f ? bakedAnswer(f, key) : null;
        } catch {
        }
        return b ? { tag: SOME, fields: [bytesValue(b)] } : { tag: NONE, fields: [] };
      };
    // A bake's words (G16b3b), little-endian, read where the bytes are:
    // the world's bytes as they came, or the bytes copied out once.
    case "bakedInt32":
      return (b, p) => norm(BigInt(bakedWord(b, p, 4, (v, i) => v.getInt32(i, true))));
    case "bakedFloat32":
      return (b, p) => bakedWord(b, p, 4, (v, i) => {
        const x = v.getFloat32(i, true);
        return Number.isFinite(x) ? x : 0;
      });
    case "bakedFloat64":
      return (b, p) => bakedWord(b, p, 8, (v, i) => {
        const x = v.getFloat64(i, true);
        return Number.isFinite(x) ? x : 0;
      });
    case "environmentVariable":
      return (name) => {
        const v = rt2.world?.environmentVariable?.(name) ?? null;
        return v === null ? { tag: NONE, fields: [] } : { tag: SOME, fields: [v.normalize("NFC")] };
      };
    case "fetchText":
      return (u) => tried(() => w("fetchText")(u));
    // A fetch as a ticket (L150b, C182), as run.ts starts one: in the
    // background where the world can, else fetched now and ready at once.
    case "startFetch":
      return (u) => tried(() => rt2.world?.startFetch ? timers.fetch(w("startFetch")(u)) : { tag: TICKET_V.timer, fields: [0, w("fetchText")(u)] });
    case "sendRequest":
      return (r) => tried(() => responseValue(w("sendRequest")(plainRequest(r))));
    case "random":
      return () => (rt2.world?.random ?? worldRandom)();
    case "print":
      return (s) => {
        rt2.print(s);
        return [];
      };
    // The files `with open file` keeps open (L213c3), as run.ts answers
    // them: what goes wrong is an answer (none, false), never a throw.
    case "keptOpen":
      return (p) => {
        try {
          return { tag: SOME, fields: [w("openFile")(p)] };
        } catch {
          return { tag: NONE, fields: [] };
        }
      };
    case "keptLine":
      return (f) => {
        let l = null;
        try {
          l = w("fileLine")(Number(f));
        } catch {
        }
        return l === null ? { tag: NONE, fields: [] } : { tag: SOME, fields: [l.normalize("NFC")] };
      };
    case "keptAddLine":
      return (f, s) => {
        try {
          w("fileAddLine")(Number(f), s);
          return true;
        } catch {
          return false;
        }
      };
    case "keptBytes":
      return (f, n) => {
        let b = null;
        try {
          b = w("fileBytes")(Number(f), Math.max(0, Number(n)));
        } catch {
        }
        return bytesValue(b ?? new Uint8Array(0));
      };
    case "keptAddBytes":
      return (f, b) => {
        try {
          w("fileAddBytes")(Number(f), plainBytes(b));
          return true;
        } catch {
          return false;
        }
      };
    case "keptClose":
      return (f) => {
        try {
          w("closeFile")(Number(f));
        } catch {
        }
        return [];
      };
    case "log":
      return (s) => {
        (rt2.world?.log ?? rt2.print)(s);
        return [];
      };
    case "printError":
      return (s) => {
        w("error")(s);
        return [];
      };
    case "readInput":
      return () => tried(() => w("input")());
    case "readLine":
      return () => tried(() => {
        const l = w("readLine")();
        return l === null ? { tag: NONE, fields: [] } : { tag: SOME, fields: [l] };
      });
    case "readFile":
      return (p) => tried(() => w("readFile")(p));
    case "writeFile":
      return (p, s) => tried(() => {
        w("writeFile")(p, s);
        return [];
      });
    case "appendFile":
      return (p, s) => tried(() => {
        w("appendFile")(p, s);
        return [];
      });
    case "fileExists":
      return (p) => w("fileExists")(p);
    case "readBytes":
      return (p) => tried(() => bytesValue(w("readBytes")(p)));
    case "writeBytes":
      return (p, b) => tried(() => {
        w("writeBytes")(p, plainBytes(b));
        return [];
      });
    case "offerFile":
      return (n, b) => tried(() => {
        w("offerFile")(n, plainBytes(b));
        return [];
      });
    case "askForFile":
      return (k) => tried(() => bytesValue(w("askForFile")(k)));
    // A zone's offset (L188), NaN for a zone the host doesn't know.
    case "zoneOffset":
      return (z, s) => zoneOffset(z, s)[0] ?? NaN;
    case "listFolder":
      return (p) => tried(() => toList(w("listFolder")(p)));
    case "fileInfo":
      return (p) => tried(() => fileInfoValue(w("fileInfo")(p)));
    case "openOutside":
      return (p) => tried(() => {
        w("openOutside")(p);
        return [];
      });
  }
  return () => {
    throw new Unsupported(`world ${op}`);
  };
}
function coreRuntime(tables, worlds, rt2, code, info, hostOps) {
  const held2 = rt2.cells ?? new Cells(equal), rand = randFns(new Uint32Array(4)), cells = cellFns(held2);
  const readPaths = (n) => {
    const [need, keep] = n.slice("readPaths:".length).split("|");
    const keys = need.split(","), kept2 = keep ? keep.split(",") : [];
    held2.knowLists(LIST_SHAPE);
    return (c) => {
      try {
        return held2.readPaths(c, keys, kept2);
      } catch (e) {
        if (e instanceof NoValue) throw FAIL;
        throw e;
      }
    };
  };
  const timers = worldTimers((m) => {
    throw new Aborted2(m, 0);
  });
  let spend = () => true;
  const handlers = [];
  const hin = (f) => {
    const d = DRIVING, at = d ? d.length - 1 : -1;
    return handlers.push(Object.assign(f, { e: "", cutDrive: d, cutAt: at, cutGen: d?.[at], cutN: handlers.length })) - 1;
  }, hout = (n) => {
    handlers.length = Math.min(handlers.length, n);
    return true;
  };
  return { ...RUNTIME, hin, hout, spending: (f) => {
    spend = f;
  }, rt: (n, b) => n.startsWith("readPaths:") ? readPaths(n) : rtFn(n, b, tables, rand, cells, code, () => spend(), info, rt2, handlers, hostOps), worlds: worlds.map((op) => worldFn(op, rt2, timers, handlers)), abort: (reason, esc) => {
    throw new Aborted2(reason, esc);
  } };
}
function runCoreFn(fn, m, args, rt2) {
  const err = rt2.world?.error ?? rt2.print;
  let v;
  try {
    const xs = m.args ? [toList(args)] : [];
    if (m.rest) fn(...xs, (x) => {
      v = x;
      return true;
    });
    else v = fn(...xs);
  } catch (e) {
    if (e instanceof Aborted2) {
      err(String(e.reason));
      return 1;
    }
    if (e instanceof Stopped) {
      err(e.defName ? `${e.message} (in ${e.defName})` : e.message);
      return 1;
    }
    if (e === FAIL) throw new Error("main had no answer");
    throw e;
  }
  return m.result === "other" ? 0 : Number(v);
}

// src/lang/world.ts
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
function nodeWorld() {
  let buffered = "";
  let ended = false;
  const chunk = Buffer.alloc(1 << 16);
  const more = () => {
    if (ended) return false;
    let n = 0;
    for (; ; ) {
      try {
        n = readSync(0, chunk, 0, chunk.length, null);
        break;
      } catch (e) {
        const code = e.code;
        if (code === "EAGAIN") continue;
        if (code === "EOF") {
          n = 0;
          break;
        }
        throw e;
      }
    }
    if (n === 0) {
      ended = true;
      return false;
    }
    buffered += chunk.toString("utf8", 0, n);
    return true;
  };
  const plain2 = (e, path) => {
    const code = e.code;
    if (code === "ENOENT") throw new Error(`no such file or folder: ${path}`);
    if (code === "EISDIR") throw new Error(`${path} is a folder, not a file`);
    if (code === "ENOTDIR") throw new Error(`${path} is not a folder`);
    if (code === "EACCES") throw new Error(`not allowed to use ${path}`);
    throw e;
  };
  const fetched = /* @__PURE__ */ new Map();
  const sent = /* @__PURE__ */ new Map();
  const sendOnce = (r) => {
    try {
      const got = JSON.parse(execFileSync(process.execPath, ["-e", SEND, JSON.stringify({ ...r, body: base64Of(r.body) })], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }));
      return { ...got, body: bytesOfBase64(got.body) };
    } catch (e) {
      const why = String(e.stderr ?? "").trim() || e.message;
      return { error: `could not send ${r.method} ${r.url}: ${why}` };
    }
  };
  const fetchOnce = (url) => {
    try {
      return { text: execFileSync(process.execPath, ["-e", FETCH, url], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }) };
    } catch (e) {
      const why = String(e.stderr ?? "").trim() || e.message;
      return { error: `could not fetch ${url}: ${why}` };
    }
  };
  const open = /* @__PURE__ */ new Map();
  const piece = Buffer.alloc(1 << 16);
  return {
    openFile: (path) => {
      const fd = openSync(path, "a+");
      open.set(fd, { at: 0, rest: Buffer.alloc(0), ended: false });
      return fd;
    },
    fileLine: (fd) => {
      const f = open.get(fd);
      if (!f) return null;
      while (!f.ended && !f.rest.includes(10)) {
        const n = readSync(fd, piece, 0, piece.length, f.at);
        if (n === 0) f.ended = true;
        else {
          f.at += n;
          f.rest = Buffer.concat([f.rest, piece.subarray(0, n)]);
        }
      }
      if (!f.rest.length) return null;
      const end = f.rest.indexOf(10), raw = end < 0 ? f.rest : f.rest.subarray(0, end);
      f.rest = end < 0 ? Buffer.alloc(0) : f.rest.subarray(end + 1);
      const line = raw.toString("utf8");
      return line.endsWith("\r") ? line.slice(0, -1) : line;
    },
    fileAddLine: (fd, text) => {
      if (!open.has(fd)) throw new Error("that file is closed");
      writeSync(fd, text + "\n");
    },
    // Bytes from the same place lines are read from: what a line read
    // left over first.
    fileBytes: (fd, count) => {
      const f = open.get(fd);
      if (!f) return null;
      while (!f.ended && f.rest.length < count) {
        const n = readSync(fd, piece, 0, piece.length, f.at);
        if (n === 0) f.ended = true;
        else {
          f.at += n;
          f.rest = Buffer.concat([f.rest, piece.subarray(0, n)]);
        }
      }
      const out = Uint8Array.from(f.rest.subarray(0, count));
      f.rest = f.rest.subarray(out.length);
      return out;
    },
    fileAddBytes: (fd, bytes) => {
      if (!open.has(fd)) throw new Error("that file is closed");
      writeSync(fd, bytes);
    },
    closeFile: (fd) => {
      if (open.delete(fd)) closeSync(fd);
    },
    error: (line) => process.stderr.write(line + "\n"),
    log: (line) => process.stderr.write(line + "\n"),
    input: () => {
      while (more()) ;
      const all = buffered;
      buffered = "";
      return all;
    },
    readLine: () => {
      while (!buffered.includes("\n") && more()) ;
      if (!buffered) return null;
      const at = buffered.indexOf("\n");
      const line = at < 0 ? buffered : buffered.slice(0, at);
      buffered = at < 0 ? "" : buffered.slice(at + 1);
      return line.endsWith("\r") ? line.slice(0, -1) : line;
    },
    readFile: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch (e) {
        return plain2(e, path);
      }
    },
    writeFile: (path, text) => {
      try {
        writeFileSync(path, text);
      } catch (e) {
        plain2(e, path);
      }
    },
    appendFile: (path, text) => {
      try {
        appendFileSync(path, text);
      } catch (e) {
        plain2(e, path);
      }
    },
    fileExists: (path) => existsSync(path),
    environmentVariable: (name) => process.env[name] ?? null,
    listFolder: (path) => {
      try {
        return readdirSync(path).sort();
      } catch (e) {
        return plain2(e, path);
      }
    },
    // The platform's opener, waited for: it hands the path on and returns
    // (TERS_OPEN_OUTSIDE names another command, for a test).
    openOutside: (path) => {
      try {
        lstatSync(path);
      } catch (e) {
        plain2(e, path);
      }
      const [cmd, ...pre] = process.env.TERS_OPEN_OUTSIDE ? [process.env.TERS_OPEN_OUTSIDE] : process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["cmd", "/c", "start", ""] : ["xdg-open"];
      const r = spawnSync(cmd, [...pre, path], { stdio: "ignore", timeout: 1e4, windowsHide: true });
      if (r.error || r.status !== 0) throw new Error(`could not open ${path} outside: ${r.error ? r.error.message : `${cmd} ended with ${r.status}`}`);
    },
    fileInfo: (path) => {
      try {
        const s = lstatSync(path);
        return { kind: s.isFile() ? "file" : s.isDirectory() ? "folder" : s.isSymbolicLink() ? "link" : "special", size: s.size, modified: s.mtimeMs / 1e3 };
      } catch (e) {
        return plain2(e, path);
      }
    },
    readBytes: (path) => {
      try {
        return new Uint8Array(readFileSync(path));
      } catch (e) {
        return plain2(e, path);
      }
    },
    writeBytes: (path, bytes) => {
      try {
        writeFileSync(path, bytes);
      } catch (e) {
        plain2(e, path);
      }
    },
    // The person's file (L271): written in the folder this runs in, under
    // its name alone; there's no one here to choose one.
    offerFile: (name, bytes) => {
      const path = basename(name) || "file";
      try {
        writeFileSync(path, bytes);
      } catch (e) {
        plain2(e, path);
      }
    },
    askForFile: () => {
      throw new Error("there's no one to choose a file on the command line: read one with read bytes");
    },
    fetchText: (url) => {
      let r = fetched.get(url);
      if (!r) fetched.set(url, r = fetchOnce(url));
      if ("error" in r) throw new Error(r.error);
      return r.text;
    },
    sendRequest: (request) => {
      const key = requestKey(request);
      let r = sent.get(key);
      if (!r) sent.set(key, r = sendOnce(request));
      if ("error" in r) throw new Error(r.error);
      return r;
    },
    // In the background (L150b): a child Node fetches into a folder of its
    // own and writes `done` last, so the program goes on and looks when it
    // awaits. A body this run already has is answered at once.
    startFetch: (url) => {
      const had = fetched.get(url);
      if (had) return () => had;
      const dir = mkdtempSync(join(tmpdir(), "lab-fetch-"));
      spawn(process.execPath, ["-e", FETCH_INTO, url, dir], { stdio: "ignore", detached: false }).unref();
      return () => {
        const known2 = fetched.get(url);
        if (known2) return known2;
        if (!existsSync(join(dir, "done"))) return null;
        const failed = readFileSync(join(dir, "done"), "utf8");
        const r = failed ? { error: `could not fetch ${url}: ${failed}` } : { text: readFileSync(join(dir, "body"), "utf8") };
        rmSync(dir, { recursive: true, force: true });
        fetched.set(url, r);
        return r;
      };
    },
    random: worldRandom,
    randomSeed: () => Math.floor(worldRandom() * 4294967296),
    now: Date.now,
    // Sleeping without spinning: wait on a word nobody will ever change.
    wait: (ms) => {
      if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    }
  };
}
var FETCH = `
fetch(process.argv[1]).then(async (r) => {
  if (!r.ok) { process.stderr.write(r.status + " " + r.statusText); process.exit(2); }
  process.stdout.write(await r.text());
}, (e) => { process.stderr.write(String(e.cause?.message ?? e.message)); process.exit(2); });
`;
var SEND = `
const r = JSON.parse(process.argv[1]);
const init = { method: r.method, headers: r.headers };
if (r.body !== "" && !["GET", "HEAD"].includes(r.method.toUpperCase())) init.body = Buffer.from(r.body, "base64");
fetch(r.url, init).then(async (res) => {
  process.stdout.write(JSON.stringify({ status: res.status, headers: [...res.headers], body: Buffer.from(await res.arrayBuffer()).toString("base64") }));
}, (e) => { process.stderr.write(String(e.cause?.message ?? e.message)); process.exit(2); });
`;
var FETCH_INTO = `
const { writeFileSync } = require("node:fs"), { join } = require("node:path");
const [url, dir] = process.argv.slice(1);
const done = (why) => writeFileSync(join(dir, "done"), why);
fetch(url).then(async (r) => {
  if (!r.ok) return done(r.status + " " + r.statusText);
  writeFileSync(join(dir, "body"), await r.text());
  done("");
}, (e) => done(String(e.cause?.message ?? e.message)));
`;

// src/lang/worldlog.ts
var WRITES = /* @__PURE__ */ new Set(["error", "log", "writeFile", "appendFile", "writeBytes", "offerFile", "openOutside", "wait"]);
var MAIN_LOG_CAP = 8 * 1024 * 1024;
var budget = (cap = MAIN_LOG_CAP) => ({ cap, used: 0 });
var fits = (log, b, e) => {
  if (log[log.length - 1]?.op === "logFull") return false;
  if (!b || (b.used += sizeOf(e)) <= b.cap) return true;
  log.push({ op: "logFull", args: [b.cap] });
  return false;
};
function logged(world, log = [], o = {}) {
  const out = { ...world };
  const random = { state: () => gen?.state?.() ?? [], set: (s) => {
    if (!s.length) gen = null;
    else {
      gen ??= seededGenerator(0);
      gen.set(s);
    }
  } };
  const b = o.budget ?? (o.cap !== void 0 ? budget(o.cap) : void 0);
  const push = (e) => {
    if (!o.quiet?.() && fits(log, b, e)) log.push(e);
  };
  let gen = null;
  for (const [op, f] of Object.entries(world)) {
    if (typeof f !== "function") continue;
    const call = f;
    if (op === "random" && o.seeded) {
      out[op] = () => {
        if (!gen) {
          const seed = world.randomSeed ? world.randomSeed() : Math.floor(world.random() * 4294967296);
          push({ op: "randomSeed", args: [], answer: seed });
          gen = seededGenerator(seed);
        }
        return gen.next();
      };
      continue;
    }
    if (WRITES.has(op)) {
      out[op] = (...args) => {
        push({ op, args, write: true });
        return call(...args);
      };
      continue;
    }
    if (op === "now" && o.inView) {
      out[op] = (...args) => {
        const answer = call(...args);
        if (!o.inView()) push({ op, args, answer });
        return answer;
      };
      continue;
    }
    if (op === "startFetch") {
      out[op] = (url) => {
        const poll = call(url);
        return () => {
          const r = poll();
          if (r) push({ op: "fetchArrived", args: [url], answer: r });
          return r;
        };
      };
      continue;
    }
    out[op] = (...args) => {
      try {
        const answer = call(...args);
        push({ op, args, answer });
        return answer;
      } catch (e) {
        push({ op, args, threw: e.message });
        throw e;
      }
    };
  }
  return { world: out, log, random };
}
var sizeOf = (e) => 48 + weigh(e.args) + weigh(e.answer);
var weigh = (x) => typeof x === "string" ? x.length * 2 : x instanceof Uint8Array ? x.length : Array.isArray(x) ? x.reduce((n, v) => n + weigh(v), 8) : x && typeof x === "object" ? Object.values(x).reduce((n, v) => n + weigh(v), 16) : 8;
var logText = (log) => JSON.stringify(log, (_, v) => v instanceof Uint8Array ? { bytes: [...v] } : v);

// cli/p.mjs
import { writeFileSync as $writeLog } from "node:fs";
useBuiltins({ "builtin.int.add": int$add, "builtin.int.show": int$show }, {});
var $logTo = process.env.TERS_LOG;
var $logged = $logTo ? logged(nodeWorld(), [], { cap: MAIN_LOG_CAP }) : null;
if ($logged) process.on("exit", () => $writeLog($logTo, logText($logged.log)));
var rt = { print: (s) => console.log(s), world: $logged ? $logged.world : nodeWorld() };
var R = coreRuntime([], ["print", "perform:std.send:0", "perform:std.receive:0"], rt, void 0);
var defs = (function(R2) {
  let depth = 0, lifts = 0;
  class K0 {
    constructor(x0) {
      this.f0 = x0;
    }
    get fields() {
      return [this.f0];
    }
  }
  K0.prototype.tag = "std.optional.some";
  K0.prototype.$c = 1;
  class K1 {
    constructor() {
    }
    get fields() {
      return [];
    }
  }
  K1.prototype.tag = "std.unit.unit";
  class K2 {
    constructor() {
    }
    get fields() {
      return [];
    }
  }
  K2.prototype.tag = "std.optional.none";
  K2.prototype.$c = 0;
  class K3 {
    constructor(x0, x1) {
      this.f0 = x0;
      this.f1 = x1;
    }
    get fields() {
      return [this.f0, this.f1];
    }
  }
  K3.prototype.tag = 0;
  K3.prototype.$c = 0;
  class K4 {
    constructor(x0) {
      this.f0 = x0;
    }
    get fields() {
      return [this.f0];
    }
  }
  K4.prototype.tag = 1;
  K4.prototype.$c = 1;
  const c0 = R2.closure(f9, [], void 0, true);
  const c1 = R2.closure(f11, [], void 0, true);
  const c2 = R2.closure(f2, []);
  const c3 = R2.closure(f7, []);
  const c4 = [0, 1];
  const c5 = new K1();
  const c6 = new K2();
  const c7 = ["std.optional.none", "std.optional.some"];
  const rt0 = R2.rt("handleK:std.receive::-:k:");
  const rt1 = R2.rt("handleK:std.send::-:k:");
  const rt2 = R2.rt("int.show", ["builtin.int.show", false]);
  const rt3 = R2.rt("int.add", ["builtin.int.add", false]);
  const w0 = R2.worlds[0];
  const w1 = R2.worlds[1];
  const w2 = R2.worlds[2];
  function f0() {
    let l0, l1, l2;
    l0 = c0;
    l1 = c1;
    l2 = rt0(R2.closure(f4, [l1], void 0, true), c2);
    return w0(rt2(R2.ck(R2.ap(l2, rt1(R2.closure(f8, [l0], void 0, true), c3)))));
  }
  function f1(l0, l1) {
    let l2, l3;
    const t0 = rt0(R2.closure(f4, [l1], void 0, true), c2);
    l3 = l0;
    l2 = t0;
    return R2.ck(R2.ap(l2, rt1(R2.closure(f8, [l3], void 0, true), c3)));
  }
  function f2(l0, l1) {
    return R2.closure(f3, [l1]);
  }
  function f3(l0, l1) {
    if (depth > 1e3) return R2.drive(f3$h(l0, l1));
    depth++;
    const r = f3$b(l0, l1);
    depth--;
    return r;
  }
  function f3$b(l0, l1) {
    let l2, l3, l4, l5, l6, l7, l8, l10, l11;
    l2 = l0.caps[0];
    l3 = l1;
    switch (l3.$c ?? R2.caseOf(l3, c4)) {
      case 0: {
        l4 = l3.f0 ?? l3.fields[0];
        l5 = l3.f1 ?? l3.fields[1];
        l6 = l2;
        l8 = R2.ck(R2.ap(l6, new K0(l4)));
        l7 = l5;
        const t0 = R2.ap(l7, c5);
        if (t0 === R2.FAIL) return R2.FAIL;
        return R2.ap(l8, t0);
      }
      case 1: {
        l10 = l2;
        l11 = R2.ck(R2.ap(l10, c6));
        return R2.ap(l11, l1);
      }
    }
  }
  function* f3$h(l0, l1) {
    let l2, l3, l4, l5, l6, l7, l8, l10, l11;
    l2 = l0.caps[0];
    l3 = l1;
    switch (l3.$c ?? R2.caseOf(l3, c4)) {
      case 0: {
        l4 = l3.f0 ?? l3.fields[0];
        l5 = l3.f1 ?? l3.fields[1];
        l6 = l2;
        l8 = R2.ck(R2.ap(l6, new K0(l4)));
        l7 = l5;
        const t0 = R2.ap(l7, c5);
        if (t0 === R2.FAIL) return R2.FAIL;
        return R2.tc(R2.aph, [l8, t0]);
      }
      case 1: {
        l10 = l2;
        l11 = R2.ck(R2.ap(l10, c6));
        return R2.tc(R2.aph, [l11, l1]);
      }
    }
  }
  function f4(l0, l1) {
    let l2, l3;
    l2 = l0.caps[0];
    l3 = l2;
    return R2.ap(l3, R2.closure(f13, [l1]));
  }
  function f5(l0, l1) {
    let l2;
    l2 = l0.caps[0];
    return l2;
  }
  function f6(l0) {
    return rt1(R2.closure(f8, [l0], void 0, true), c3);
  }
  function f7(l0, l1, l2) {
    return new K3(l1, l2);
  }
  function f8(l0, l1) {
    let l2, l3;
    l2 = l0.caps[0];
    l3 = l2;
    return R2.ap(l3, R2.closure(f14, [l1]));
  }
  function f9(l0, l1) {
    return f10(l1);
  }
  function f10(l0) {
    w0("sends 1");
    return w1(1, R2.closure(f16, [l0]));
  }
  function f11(l0, l1) {
    return f12(0, l1);
  }
  function f12(l0, l1) {
    if (depth > 1e3) return R2.drive(f12$h(l0, l1));
    depth++;
    const r = f12$b(l0, l1);
    depth--;
    return r;
  }
  function f12$b(l0, l1) {
    R2.step();
    return w2(R2.closure(f17, [l1, l0]));
  }
  function* f12$h(l0, l1) {
    R2.step();
    return R2.tc(R2.wy, [w2, R2.closure(f17, [l1, l0])]);
  }
  function f13(l0, l1) {
    let l2, l3, l4;
    l2 = l0.caps[0];
    l3 = l1;
    l4 = l2;
    return R2.ap(l4, R2.closure(f5, [l3]));
  }
  function f14(l0, l1) {
    let l2, l3;
    l2 = l0.caps[0];
    l3 = l2;
    return R2.ap(l3, new K4(l1));
  }
  function f15(l0, l1) {
    if (depth > 1e3) return R2.drive(f15$h(l0, l1));
    depth++;
    const r = f15$b(l0, l1);
    depth--;
    return r;
  }
  function f15$b(l0, l1) {
    let l2, l3;
    l2 = l0.caps[0];
    l3 = l2;
    return R2.ap(l3, w0("producer done"));
  }
  function* f15$h(l0, l1) {
    let l2, l3;
    l2 = l0.caps[0];
    l3 = l2;
    return R2.tc(R2.aph, [l3, w0("producer done")]);
  }
  function f16(l0, l1) {
    if (depth > 1e3) return R2.drive(f16$h(l0, l1));
    depth++;
    const r = f16$b(l0, l1);
    depth--;
    return r;
  }
  function f16$b(l0, l1) {
    let l2;
    l2 = l0.caps[0];
    w0("sends 2");
    return w1(2, R2.closure(f15, [l2]));
  }
  function* f16$h(l0, l1) {
    let l2;
    l2 = l0.caps[0];
    w0("sends 2");
    return R2.tc(R2.wy, [w1, 2, R2.closure(f15, [l2])]);
  }
  function f17(l0, l1) {
    if (depth > 1e3) return R2.drive(f17$h(l0, l1));
    depth++;
    const r = f17$b(l0, l1);
    depth--;
    return r;
  }
  function f17$b(l0, l1) {
    let l2, l3, l4, l5, l6, l7;
    l2 = l0.caps[0];
    l3 = l0.caps[1];
    l4 = l1;
    l6 = l4;
    switch (l6.$c ?? R2.caseOf(l6, c7)) {
      case 0: {
        l5 = l2;
        return R2.ap(l5, l3);
      }
      case 1: {
        l7 = l6.f0 ?? l6.fields[0];
        w0("got " + rt2(l7));
        let t0;
        return f12(typeof l3 === "number" && typeof l7 === "number" && (t0 = l3 + l7) > -268435456 && t0 < 268435456 ? t0 : rt3(l3, l7), l2);
      }
    }
  }
  function* f17$h(l0, l1) {
    let l2, l3, l4, l5, l6, l7;
    l2 = l0.caps[0];
    l3 = l0.caps[1];
    l4 = l1;
    l6 = l4;
    switch (l6.$c ?? R2.caseOf(l6, c7)) {
      case 0: {
        l5 = l2;
        return R2.ap(l5, l3);
      }
      case 1: {
        l7 = l6.f0 ?? l6.fields[0];
        w0("got " + rt2(l7));
        let t0;
        return R2.tc(f12$h, [typeof l3 === "number" && typeof l7 === "number" && (t0 = l3 + l7) > -268435456 && t0 < 268435456 ? t0 : rt3(l3, l7), l2]);
      }
    }
  }
  f3.h = f3$h;
  f15.h = f15$h;
  f16.h = f16$h;
  f17.h = f17$h;
  return { f0: (...xs) => {
    const d = depth;
    try {
      return f0(...xs);
    } finally {
      depth = d;
    }
  }, f1: (...xs) => {
    const d = depth;
    try {
      return f1(...xs);
    } finally {
      depth = d;
    }
  }, f2: (...xs) => {
    const d = depth;
    try {
      return f2(...xs);
    } finally {
      depth = d;
    }
  }, f3: (...xs) => {
    const d = depth;
    try {
      return R2.ck(f3(...xs));
    } finally {
      depth = d;
    }
  }, f4: (...xs) => {
    const d = depth;
    try {
      return R2.ck(f4(...xs));
    } finally {
      depth = d;
    }
  }, f5: (...xs) => {
    const d = depth;
    try {
      return f5(...xs);
    } finally {
      depth = d;
    }
  }, f6: (...xs) => {
    const d = depth;
    try {
      return f6(...xs);
    } finally {
      depth = d;
    }
  }, f7: (...xs) => {
    const d = depth;
    try {
      return f7(...xs);
    } finally {
      depth = d;
    }
  }, f8: (...xs) => {
    const d = depth;
    try {
      return R2.ck(f8(...xs));
    } finally {
      depth = d;
    }
  }, f9: (...xs) => {
    const d = depth;
    try {
      return f9(...xs);
    } finally {
      depth = d;
    }
  }, f10: (...xs) => {
    const d = depth;
    try {
      return f10(...xs);
    } finally {
      depth = d;
    }
  }, f11: (...xs) => {
    const d = depth;
    try {
      return f11(...xs);
    } finally {
      depth = d;
    }
  }, f12: (...xs) => {
    const d = depth;
    try {
      return f12(...xs);
    } finally {
      depth = d;
    }
  }, f13: (...xs) => {
    const d = depth;
    try {
      return R2.ck(f13(...xs));
    } finally {
      depth = d;
    }
  }, f14: (...xs) => {
    const d = depth;
    try {
      return R2.ck(f14(...xs));
    } finally {
      depth = d;
    }
  }, f15: (...xs) => {
    const d = depth;
    try {
      return R2.ck(f15(...xs));
    } finally {
      depth = d;
    }
  }, f16: (...xs) => {
    const d = depth;
    try {
      return f16(...xs);
    } finally {
      depth = d;
    }
  }, f17: (...xs) => {
    const d = depth;
    try {
      return R2.ck(f17(...xs));
    } finally {
      depth = d;
    }
  } };
})(R);
process.exitCode = runCoreFn(defs.f0, { "args": false, "result": "other" }, process.argv.slice(2), rt);
