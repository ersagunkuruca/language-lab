#!/usr/bin/env node
// quorum, written by hand: the JavaScript the compiler should aim to produce
// for compiler/gaps/quorum (GAPS.md round 27). The same program, with the
// same output and exit codes:
// - replicas keep a store of stamped values; a client writes to every
//   replica and succeeds when a write quorum acknowledges, and reads from
//   every replica and takes the newest of a read quorum's answers (Gifford,
//   "Weighted voting for replicated data", SOSP 1979), with stamps a count
//   and a writer (Lamport, "Time, clocks, and the ordering of events in a
//   distributed system", CACM 21(7), 1978), and the replicas a read found
//   behind sent the newest version (read repair, as in DeCandia et al.,
//   "Dynamo: Amazon's highly available key-value store", SOSP 2007);
// - the program runs it under `simulated(seed, …)`, the language's
//   deterministic simulation (after FoundationDB's, Will Wilson, 2014): a
//   clock that never waits, timers, `together` and `within`. Here that is a
//   discrete-event simulation: a binary heap of timed events, each
//   continuing one client where it waited, and a timeout cancelled by
//   marking it stale. Random numbers come from the language's own seeded
//   generator (xoshiro128**, Blackman and Vigna 2018, through random.ts),
//   drawn in the order the program draws them. A try again waits the
//   backoff times the tries with jitter (Marc Brooker, "Exponential backoff
//   and jitter", AWS Architecture Blog, 2015).
//
// `io` is the world: readFile (which throws an Error when it can't), print
// and printError. A failure becomes the program's Abort.
//
// Run: node compiler/gaps/quorum.ideal.js cluster.txt seed

import { fileURLToPath } from "node:url";
import { seededGenerator } from "../../ters/src/lang/random.ts";

class Abort { constructor(why) { this.why = why; } }
const abort = (why) => { throw new Abort(why); };

// ---- Reading the cluster file ----
const words = (line) => line.split(" ").filter((w) => w !== "");
const at = (n) => `line ${n}: `;
const badLine = (n) => abort(at(n) + "expected replica, quorum, timeout, retries, backoff or op");
// As `read number` reads a Float64 and `read whole number` an Int.
function amount(w, n) {
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(w)) abort(at(n) + "not a number: " + w);
  return Number(w);
}
function whole(w, n) {
  if (!/^[+-]?\d+$/.test(w)) abort(at(n) + "not a whole number: " + w);
  return Number(w);
}
function entryOf(ws, n) {
  const [w, ...rest] = ws;
  if (w === "replica") {
    if (rest.length !== 3) badLine(n);
    return { kind: "peer", name: rest[0], latency: amount(rest[1], n), loss: amount(rest[2], n), line: n };
  }
  if (w === "quorum") {
    if (rest.length !== 2) badLine(n);
    return { kind: "quorum", reads: whole(rest[0], n), writes: whole(rest[1], n), line: n };
  }
  if (w === "timeout" || w === "retries" || w === "backoff") {
    if (rest.length !== 1) badLine(n);
    return { kind: "setting", name: w, amount: amount(rest[0], n), line: n };
  }
  if (w === "op") {
    if (rest.length === 0) badLine(n);
    const [who, kind, ...args] = rest;
    let op;
    if (kind === "put" && args.length === 2) op = { kind: "put", key: args[0], value: args[1] };
    else if (kind === "get" && args.length === 1) op = { kind: "get", key: args[0] };
    else if (kind === "pause" && args.length === 1) op = { kind: "pause", ms: amount(args[0], n) };
    else badLine(n);
    return { kind: "task", client: who, op, line: n };
  }
  return badLine(n);
}

function clusterOf(text) {
  const es = [], lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const ws = words(lines[i]);
    if (ws.length === 0 || lines[i].startsWith("#")) continue;
    es.push(entryOf(ws, i + 1));
  }
  const ps = es.filter((e) => e.kind === "peer"), ss = es.filter((e) => e.kind === "setting");
  const ts = es.filter((e) => e.kind === "task"), qs = es.filter((e) => e.kind === "quorum");
  for (const p of ps) {
    const f = ps.find((o) => o.name === p.name);
    if (f.line !== p.line) abort(at(p.line) + `replica ${p.name} again (first on line ${f.line})`);
    if (!(p.latency > 0)) abort(at(p.line) + "a replica's time is above 0");
    if (p.loss < 0 || !(p.loss < 1)) abort(at(p.line) + "a replica's chance of loss is from 0 up to 1");
  }
  for (const s of ss) {
    const f = ss.find((o) => o.name === s.name);
    if (f.line !== s.line) abort(at(s.line) + `${s.name} again (first on line ${f.line})`);
  }
  const n = ps.length;
  let reads = (n >> 1) + 1, writes = reads;
  if (qs.length > 1) abort(at(qs[1].line) + `quorum again (first on line ${qs[0].line})`);
  if (qs.length === 1) {
    const q = qs[0];
    if (q.reads < 1 || q.reads > n || q.writes < 1 || q.writes > n) abort(at(q.line) + `reads and writes are from 1 to ${n}, the replicas there are`);
    ({ reads, writes } = q);
  }
  if (n === 0) abort("the cluster has no replicas");
  if (ts.length === 0) abort("the cluster has no ops");
  const setting = (name, d) => ss.find((s) => s.name === name)?.amount ?? d;
  const clients = [...new Set(ts.map((t) => t.client))];
  return { peers: ps, reads, writes, timeout: setting("timeout", 50), retries: setting("retries", 2), backoff: setting("backoff", 10), clients, tasks: ts };
}

// ---- Showing numbers as the language does ----
// `show` of a Float64: up to nine decimals, trailing zeros dropped.
function showFloat(x) {
  if (Number.isInteger(x)) return String(x);
  if (x !== 0 && Math.abs(x) < 1e-6) return String(x);
  return String(Number(x.toFixed(9)));
}
// `show decimals(x, 2)`: rounded half away from 0 on the exact value.
const decimals2 = (x) => (x < 0 && x.toFixed(2) === "-0.00" ? "0.00" : x.toFixed(2));

// ---- The simulation ----
const newer = (a, b) => a.serial > b.serial || (a.serial === b.serial && b.writer < a.writer);
const showStamp = (s) => `${s.serial} ${s.writer}`;
const readText = (v) => (v ? `${v.held} (${showStamp(v.at)})` : "nothing");

// A binary heap of events by time, then by when they were made.
class Events {
  constructor() { this.t = []; this.s = []; this.f = []; this.n = 0; }
  push(time, fn) {
    const t = this.t, s = this.s, f = this.f;
    let i = t.length;
    t.push(time); s.push(this.n++); f.push(fn);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (t[p] < t[i] || (t[p] === t[i] && s[p] < s[i])) break;
      [t[p], t[i]] = [t[i], t[p]]; [s[p], s[i]] = [s[i], s[p]]; [f[p], f[i]] = [f[i], f[p]];
      i = p;
    }
  }
  pop() {
    const t = this.t, s = this.s, f = this.f;
    const top = [t[0], f[0]];
    const lt = t.pop(), ls = s.pop(), lf = f.pop();
    if (t.length) {
      t[0] = lt; s[0] = ls; f[0] = lf;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < t.length && (t[l] < t[m] || (t[l] === t[m] && s[l] < s[m]))) m = l;
        if (r < t.length && (t[r] < t[m] || (t[r] === t[m] && s[r] < s[m]))) m = r;
        if (m === i) break;
        [t[m], t[i]] = [t[i], t[m]]; [s[m], s[i]] = [s[i], s[m]]; [f[m], f[i]] = [f[i], f[m]];
        i = m;
      }
    }
    return top;
  }
  get size() { return this.t.length; }
}

function report(cl, seed, io) {
  const N = cl.peers.length;
  io.print(`${N} replicas, ${cl.clients.length} clients, ${cl.tasks.length} ops; reads ${cl.reads} and writes ${cl.writes} of ${N}; timeout ${showFloat(cl.timeout)} ms, ${showFloat(cl.retries)} retries, backoff ${showFloat(cl.backoff)} ms; seed ${showFloat(seed)}`);
  const gen = seededGenerator(seed), random = gen.next;
  const stores = cl.peers.map(() => new Map());
  const acked = new Map();
  const tally = { sent: 0, lost: 0, again: 0, repaired: 0, stale: 0, ok: 0, failed: 0, okTime: 0 };
  const ev = new Events();
  let now = 0;
  const say = (who, what) => io.print(`${decimals2(now)} ${who} ${what}`);

  // A request to every replica in `nodes`, every reply or timeout waited
  // for; `done(replies)` goes on when the last comes, replies by position.
  function round(nodes, req, done) {
    const replies = new Array(nodes.length).fill(null);
    let left = nodes.length;
    const t0 = now, deadline = t0 + cl.timeout;
    const finish = () => { if (--left === 0) done(replies); };
    nodes.forEach((i, pos) => {
      const p = cl.peers[i];
      let settled = false;
      ev.push(deadline, () => { if (settled) return false; settled = true; finish(); });
      tally.sent++;
      if (random() < p.loss) { tally.lost++; return; }
      const there = t0 + p.latency * (0.5 + random());
      ev.push(there, () => {
        if (settled) return false;
        let rep;
        if (req.write) {
          const cur = stores[i].get(req.key);
          if (!cur || newer(req.v.at, cur.at)) stores[i].set(req.key, req.v);
          rep = { ack: true };
        } else rep = { found: stores[i].get(req.key) ?? null };
        if (random() < p.loss) { tally.lost++; return; }
        const back = now + p.latency * (0.5 + random());
        ev.push(back, () => { if (settled) return false; settled = true; replies[pos] = rep; finish(); });
      });
    });
  }
  const all = cl.peers.map((_, i) => i);
  const replied = (rs) => rs.reduce((n, r) => n + (r ? 1 : 0), 0);
  // Rounds until enough reply, up to the retries; then `done(rs, n)` or
  // `gaveUp(n)`.
  function attempt(req, need, n, done, gaveUp) {
    round(all, req, (rs) => {
      if (replied(rs) > need - 1) return done(rs, n);
      if (n > cl.retries) return gaveUp(n);
      ev.push(now + cl.backoff * n * (1 + random()), () => { tally.again++; attempt(req, need, n + 1, done, gaveUp); });
    });
  }
  function putTask(who, op, c, next) {
    const s = { serial: c + 1, writer: who }, start = now;
    attempt({ write: true, key: op.key, v: { held: op.value, at: s } }, cl.writes, 1, (rs, n) => {
      const cur = acked.get(op.key);
      acked.set(op.key, cur && newer(cur, s) ? cur : s);
      tally.ok++; tally.okTime += now - start;
      say(who, `put ${op.key} = ${op.value}: ok, ${replied(rs)} of ${rs.length} answered, try ${showFloat(n)}`);
      next(c + 1);
    }, (n) => {
      tally.failed++;
      say(who, `put ${op.key} = ${op.value}: failed after ${showFloat(n)} tries`);
      next(c + 1);
    });
  }
  function getTask(who, op, c, next) {
    const start = now, seen = acked.get(op.key);
    attempt({ write: false, key: op.key }, cl.reads, 1, (rs, n) => {
      let best = null;
      for (let i = rs.length - 1; i >= 0; i--) {
        const v = rs[i] && rs[i].found;
        if (v && (!best || !newer(best.at, v.at))) best = v;
      }
      const finish = (fixed) => {
        const old = seen ? !best || newer(seen, best.at) : false;
        if (old) tally.stale++;
        tally.ok++; tally.okTime += now - start;
        say(who, `get ${op.key}: ${readText(best)}, ${replied(rs)} of ${rs.length} answered, try ${showFloat(n)}, ${fixed} repaired${old ? ", STALE" : ""}`);
        next(best ? Math.max(c, best.at.serial) : c);
      };
      if (!best) return finish(0);
      const behind = all.filter((i) => rs[i] && rs[i].found !== undefined && (!rs[i].found || newer(best.at, rs[i].found.at)));
      if (behind.length === 0) return finish(0);
      round(behind, { write: true, key: op.key, v: best }, (rr) => { const k = replied(rr); tally.repaired += k; finish(k); });
    }, (n) => {
      tally.failed++;
      say(who, `get ${op.key}: failed after ${showFloat(n)} tries`);
      next(c);
    });
  }
  function client(who, ops, k, c) {
    if (k === ops.length) return;
    const op = ops[k], next = (c2) => client(who, ops, k + 1, c2);
    if (op.kind === "put") putTask(who, op, c, next);
    else if (op.kind === "get") getTask(who, op, c, next);
    else ev.push(now + op.ms * (1 + random() / 10), () => next(c));
  }
  for (const who of cl.clients) {
    const ops = cl.tasks.filter((t) => t.client === who).map((t) => t.op);
    ev.push(random() * 10, () => client(who, ops, 0, 0));
  }
  // An event that finds its branch already settled (a timeout after the
  // reply, a reply after the timeout) was dropped, and moves no clock.
  let end = 0;
  while (ev.size) { const [t, fn] = ev.pop(); now = t; if (fn() !== false) end = t; }
  now = end;

  let differing = new Set(), keys = new Set();
  for (const m of stores) for (const k of m.keys()) keys.add(k);
  for (const k of keys) if (new Set(stores.map((m) => readText(m.get(k)))).size > 1) differing.add(k);
  cl.peers.forEach((p, i) => {
    const ks = [...stores[i].keys()].sort();
    io.print(`replica ${p.name}: ${ks.length === 0 ? "empty" : ks.map((k) => `${k} = ${readText(stores[i].get(k))}`).join(", ")}`);
  });
  const d = [...differing].sort();
  io.print("replicas agree: " + (d.length === 0 ? "yes" : "no, on " + d.join(", ")));
  io.print(`ops: ${tally.ok} done, ${tally.failed} failed, ${tally.again} tries again; messages: ${tally.sent} sent, ${tally.lost} lost; ${tally.repaired} repaired; stale reads: ${tally.stale}`);
  io.print(`mean time of a done op: ${tally.ok === 0 ? "none" : decimals2(tally.okTime / tally.ok) + " ms"}; the simulation ended at ${decimals2(now)} ms`);
  io.print("credits: quorums after Gifford (1979), stamps after Lamport (1978), read repair after Dynamo (2007), a simulated world after FoundationDB (Will Wilson, 2014)");
}

export function quorum(args, io) {
  if (args.length !== 2) { io.printError("usage: quorum cluster.txt seed"); return 2; }
  try {
    let text;
    try { text = io.readFile(args[0]); } catch (e) { throw new Abort(e.message); }
    const cl = clusterOf(text);
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(args[1])) abort("the seed is not a number: " + args[1]);
    report(cl, Number(args[1]), io);
    return 0;
  } catch (e) {
    if (!(e instanceof Abort)) throw e;
    io.printError("quorum: " + e.why);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fs = await import("node:fs");
  const io = {
    readFile: (p) => {
      try { return fs.readFileSync(p, "utf8"); } catch (e) { throw e.code === "ENOENT" ? new Error(`no such file or folder: ${p}`) : e; }
    },
    print: (s) => console.log(s),
    printError: (s) => console.error(s),
  };
  process.exitCode = quorum(process.argv.slice(2), io);
}
