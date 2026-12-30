// order-book by hand (GAPS.md "Order book"): made-up messages, an order book
// that takes them, and a checksum of what it reports, as gaps/order-book
// does in Ters. The book: orders in one array, each price's in a doubly
// linked list, prices and ids by index, the best price found by walking to
// the next one in use.
//
// With -DBLOOD the messages go to Blood's engine instead (the order-book of
// github.com/anomalyco/blood-benchmarks, MIT, itself for Flash One's
// matching-engine-benchmark, MIT), 4,096 at a time as its own adapter has
// them, and its reports come back one by one to the same checksum.
// Build: cc -O2 order-book.ideal.c; run: a.out [messages, 200000]

#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

enum { NEW, CANCEL, CHANGE };
static uint64_t reports, checksum;
static inline void said(uint32_t kind, uint32_t side, uint64_t number, uint64_t id, int64_t price, uint32_t qty, uint64_t taker) {
  reports++;
  checksum = (checksum * 31 + kind + 7 * side + 11 * id + 13 * (uint64_t)price + 17 * (uint64_t)qty + 19 * taker + 23 * number) % 2147483647;
}

#ifdef BLOOD
#include "order_book.h"
typedef order_book_core_Msg Msg;
static uint64_t handle;
void ob_buf_push(const order_book_core_Report *r) {
  // A modify or a cancel that finds nothing says no side, price or quantity.
  said(r->kind, r->side, r->seq, r->order_id, r->price, r->qty, r->taker_id);
}
static void start(uint64_t n) { (void)n; blood_thread_enter(); handle = ob_init(); if (!handle) { fprintf(stderr, "no book\n"); exit(1); } }
static void take(const Msg *ms, size_t n) { ob_process_batch(handle, ms, n); }
static int64_t best(int side) { int64_t p = side ? ob_best_ask(handle) : ob_best_bid(handle); return p == INT64_MIN || p == INT64_MAX ? -1 : p; }
static uint64_t depth(int side, int64_t p) { return ob_depth_at(handle, p, side); }
#else
typedef struct { uint8_t kind; uint64_t order_id, seq; int64_t price; uint32_t qty; uint8_t side, ioc; } Msg;
enum { PRICES = 1 << 18, NONE = 0 };
typedef struct { uint64_t id; int32_t price; uint32_t qty, before, after; uint8_t side; } Order;
typedef struct { uint32_t first, last; } Level;
static Order *orders;
static uint32_t *where, used = 1, spare;
static uint64_t ids;
static Level levels[2][PRICES];
static int64_t bests[2] = { -1, PRICES };

static void start(uint64_t n) { ids = n + 2; orders = malloc(ids * sizeof *orders); where = calloc(ids, sizeof *where); }
static uint32_t found(uint64_t id) { return id < ids ? where[id] : NONE; }
static void drop(uint32_t o) {
  Order *x = &orders[o];
  int s = x->side;
  Level *l = &levels[s][x->price];
  if (x->before) orders[x->before].after = x->after; else l->first = x->after;
  if (x->after) orders[x->after].before = x->before; else l->last = x->before;
  if (!l->first && x->price == bests[s]) {
    int64_t p = x->price;
    if (s) while (p < PRICES && !levels[1][p].first) p++; else while (p >= 0 && !levels[0][p].first) p--;
    bests[s] = p;
  }
  where[x->id] = NONE;
  x->after = spare; spare = o;
}
static void rest(uint64_t id, int s, int64_t price, uint32_t qty) {
  uint32_t o = spare;
  if (o) spare = orders[o].after; else o = used++;
  Level *l = &levels[s][price];
  orders[o] = (Order){ id, price, qty, l->last, NONE, s };
  if (l->last) orders[l->last].after = o; else l->first = o;
  l->last = o;
  where[id] = o;
  if (s ? price < bests[1] : price > bests[0]) bests[s] = price;
}
static uint32_t trade(uint64_t id, int s, uint64_t number, int64_t price, uint32_t qty) {
  int t = !s;
  while (qty && (t ? bests[1] <= price && bests[1] < PRICES : bests[0] >= price && bests[0] >= 0)) {
    uint32_t o = levels[t][bests[t]].first;
    Order *x = &orders[o];
    uint32_t n = qty < x->qty ? qty : x->qty;
    said(1, 0, number, x->id, x->price, n, id);
    qty -= n; x->qty -= n;
    if (!x->qty) drop(o);
  }
  return qty;
}
static void take(const Msg *ms, size_t n) {
  for (const Msg *m = ms; m < ms + n; m++) {
    uint32_t o = found(m->order_id);
    if (m->kind == NEW) {
      if (o) continue;
      said(0, m->side, m->seq, m->order_id, m->price, m->qty, 0);
      uint32_t left = trade(m->order_id, m->side, m->seq, m->price, m->qty);
      if (left && m->ioc) said(2, m->side, m->seq, m->order_id, m->price, left, 0);
      else if (left) rest(m->order_id, m->side, m->price, left);
    } else if (!o) said(m->kind == CANCEL ? 4 : 5, 0, m->seq, m->order_id, 0, 0, 0);
    else if (m->kind == CANCEL) {
      Order x = orders[o];
      drop(o);
      said(2, x.side, m->seq, x.id, x.price, x.qty, 0);
    } else {
      int s = orders[o].side;
      drop(o);
      said(3, s, m->seq, m->order_id, m->price, m->qty, 0);
      uint32_t left = trade(m->order_id, s, m->seq, m->price, m->qty);
      if (left) rest(m->order_id, s, m->price, left);
    }
  }
}
static int64_t best(int side) { return bests[side] == PRICES ? -1 : bests[side]; }
static uint64_t depth(int side, int64_t p) { uint64_t d = 0; for (uint32_t o = levels[side][p].first; o; o = orders[o].after) d += orders[o].qty; return d; }
#endif

// The next random number (Park and Miller's).
static inline uint64_t next(uint64_t r) { return r * 48271 % 2147483647; }

int main(int argc, char **argv) {
  uint64_t n = argc > 1 ? strtoull(argv[1], NULL, 10) : 200000, d = 23, made = 0;
  int64_t middle = 100000;
  static Msg batch[4096];
  size_t k = 0;
  start(n);
  for (uint64_t i = 1; i <= n; i++) {
    uint64_t a = next(d), b = next(a), c = next(b), roll = a % 100;
    d = next(c);
    middle += (int64_t)(b % 3) - 1;
    Msg m = { 0 };
    m.seq = i;
    // An id before the first one is none: no order has it, in either book.
    int64_t old = (int64_t)made - (int64_t)(c % 1000);
    if (roll < 50) {
      m.kind = NEW; m.order_id = ++made; m.side = b / 3 % 2;
      m.price = m.side ? middle - 3 + (int64_t)(c % 20) : middle + 3 - (int64_t)(c % 20);
      m.qty = 1 + d % 100; m.ioc = d / 100 % 10 == 0;
    } else if (roll < 90) { m.kind = CANCEL; m.order_id = old < 0 ? 0 : old; }
    else { m.kind = CHANGE; m.order_id = old < 0 ? 0 : old; m.price = middle - 10 + (int64_t)(d % 20); m.qty = 1 + d / 20 % 100; }
    batch[k++] = m;
    if (k == 4096 || i == n) { take(batch, k); k = 0; }
  }
  printf("messages %" PRIu64 ", reports %" PRIu64 ", checksum %" PRIu64, n, reports, checksum);
  for (int s = 0; s < 2; s++) {
    int64_t p = best(s);
    printf(s ? ", ask " : ", bid ");
    if (p < 0) printf("none"); else printf("%" PRId64 " x %" PRIu64, p, depth(s, p));
  }
  printf("\n");
  return 0;
}
