// distances (GAPS.md round 28), written by hand: the sum of the Levenshtein
// distance of every pair of lines in a file, as compiler/gaps/distances works
// it out, in four ways a C programmer might write it.
//
//   rows      the textbook way: two rows of ints, one cell at a time
//             (Wagner and Fischer, 1974). What `distances` says, by hand.
//   diagonal  the same table a skew line at a time: every cell on an
//             anti-diagonal depends only on the two before it, so a whole
//             diagonal is worked out at once in SIMD lanes. The wavefront
//             (Wozniak, 1997, for Smith-Waterman) that a GPU needs too.
//   bits      Myers' bit-vector algorithm (1999) in Hyyro's blocks of 64
//             (2003): 64 cells of a column in a few word operations. The
//             block step follows the formulation in edlib (Sosic and
//             Sikic, 2017), written here from the papers.
//   threads   bits, with the pairs shared out over the cores.
//
// cc -O3 -march=native distances.ideal.c -lpthread -o distances-ideal
// ./distances-ideal <way> <file> [runs]: prints what `distances` prints, then
// the best of the runs' times on standard error.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <pthread.h>
#include <time.h>
#include <unistd.h>

static int count;
static char **texts;
static int *lengths;

static void readTexts(const char *path) {
  FILE *f = fopen(path, "rb");
  if (!f) { fprintf(stderr, "no such file: %s\n", path); exit(1); }
  fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
  char *all = malloc(n + 1); if (fread(all, 1, n, f) != (size_t)n) exit(1); all[n] = 0; fclose(f);
  texts = malloc(sizeof(char *) * (n + 1)); lengths = malloc(sizeof(int) * (n + 1));
  for (char *p = all; *p;) {
    char *e = strchr(p, '\n'); if (!e) e = p + strlen(p);
    if (e > p) { texts[count] = p; lengths[count] = (int)(e - p); count++; }
    if (!*e) break;
    *e = 0; p = e + 1;
  }
}

static inline int fewest(int a, int b, int c) { int m = a < b ? a : b; return m < c ? m : c; }

// rows: two rows, the shorter text across.
static int rows(const char *a, int m, const char *b, int n) {
  if (m > n) { const char *t = a; a = b; b = t; int k = m; m = n; n = k; }
  int prev[m + 1], cur[m + 1];
  for (int j = 0; j <= m; j++) prev[j] = j;
  for (int i = 1; i <= n; i++) {
    cur[0] = i;
    char c = b[i - 1];
    for (int j = 1; j <= m; j++) cur[j] = fewest(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[j - 1] != c));
    memcpy(prev, cur, sizeof(int) * (m + 1));
  }
  return prev[m];
}

// diagonal: cell (i, j) lies on diagonal d = i + j and is stored at index i.
// d2, d1, d0 are diagonals d-2, d-1, d. The inner loop has no dependence
// between its iterations, so the compiler puts it in vector lanes.
static int diagonal(const char *a, int m, const char *b, int n) {
  if (m > n) { const char *t = a; a = b; b = t; int k = m; m = n; n = k; }
  // a across (j, 0..m), b down (i, 0..n); b reversed so that b[i-1] and
  // a[j-1] on one diagonal are both read going forwards.
  int w = n + 1;
  int *buf = malloc(sizeof(int) * 3 * w);
  char *rb = malloc(n + 1);
  for (int i = 0; i < n; i++) rb[i] = b[n - 1 - i];
  int *d2 = buf, *d1 = buf + w, *d0 = buf + 2 * w;
  d1[0] = 0;                                  // diagonal 0: (0, 0)
  for (int d = 1; d <= m + n; d++) {
    int lo = d - m > 0 ? d - m : 0, hi = d < n ? d : n;  // rows i on this diagonal
    if (lo == 0) d0[0] = d;                   // (0, d): top row
    if (hi == d) d0[d] = d;                   // (d, 0): left column
    int from = lo > 1 ? lo : 1, to = hi < d - 1 ? hi : d - 1;
    // cell (i, j = d - i): above (i-1, j) on d-1 at i-1, left (i, j-1) on
    // d-1 at i, above-left (i-1, j-1) on d-2 at i-1. a[j-1] = a[d-i-1],
    // b[i-1] = rb[n-i].
    const char *ap = a + d - 1, *bp = rb + n;
    for (int i = from; i <= to; i++) {
      int up = d1[i - 1] + 1, left = d1[i] + 1, diag = d2[i - 1] + (ap[-i] != bp[-i]);
      int x = up < left ? up : left;
      d0[i] = x < diag ? x : diag;
    }
    int *t = d2; d2 = d1; d1 = d0; d0 = t;
  }
  int r = d1[n];
  free(buf); free(rb);
  return r;
}

// bits: the pattern (the shorter text) in blocks of 64 rows, the other
// text read a character at a time; Pv and Mv are the column's +1 and -1
// vertical steps, the score the bottom cell.
static int bits(const char *a, int m, const char *b, int n) {
  if (m > n) { const char *t = a; a = b; b = t; int k = m; m = n; n = k; }
  if (m == 0) return n;
  int blocks = (m + 63) / 64;
  uint64_t peq[256][blocks], pv[blocks], mv[blocks];
  memset(peq, 0, sizeof peq);
  for (int j = 0; j < m; j++) peq[(unsigned char)a[j]][j / 64] |= 1ull << (j % 64);
  for (int k = 0; k < blocks; k++) { pv[k] = ~0ull; mv[k] = 0; }
  uint64_t last = 1ull << ((m - 1) % 64);
  int score = m;
  for (int i = 0; i < n; i++) {
    uint64_t *eqs = peq[(unsigned char)b[i]];
    int hin = 1;                              // the top row goes up by one
    for (int k = 0; k < blocks; k++) {
      uint64_t eq = eqs[k], p = pv[k], q = mv[k];
      uint64_t xv = eq | q;
      if (hin < 0) eq |= 1;
      uint64_t xh = (((eq & p) + p) ^ p) | eq;
      uint64_t ph = q | ~(xh | p), mh = p & xh;
      uint64_t high = k == blocks - 1 ? last : 1ull << 63;
      int hout = (ph & high) ? 1 : (mh & high) ? -1 : 0;
      ph <<= 1; mh <<= 1;
      if (hin < 0) mh |= 1; else if (hin > 0) ph |= 1;
      pv[k] = mh | ~(xv | ph);
      mv[k] = ph & xv;
      hin = hout;
    }
    score += hin;
  }
  return score;
}

typedef int (*Way)(const char *, int, const char *, int);
static Way way;
static long long sumFrom(int lo, int step) {
  long long s = 0;
  for (int i = lo; i < count; i += step)
    for (int j = i + 1; j < count; j++) s += way(texts[i], lengths[i], texts[j], lengths[j]);
  return s;
}

typedef struct { int lo, step; long long sum; } Job;
static void *work(void *p) { Job *j = p; j->sum = sumFrom(j->lo, j->step); return 0; }
static int cores = 1;
static long long sumAll(void) {
  if (cores == 1) return sumFrom(0, 1);
  // Rows of pairs dealt round-robin, so long and short texts spread evenly.
  pthread_t t[64]; Job jobs[64];
  for (int k = 0; k < cores; k++) { jobs[k] = (Job){ k, cores, 0 }; pthread_create(&t[k], 0, work, &jobs[k]); }
  long long s = 0;
  for (int k = 0; k < cores; k++) { pthread_join(t[k], 0); s += jobs[k].sum; }
  return s;
}

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }

int main(int argc, char **argv) {
  if (argc < 3) { fprintf(stderr, "usage: distances-ideal rows|diagonal|bits|threads <file> [runs]\n"); return 2; }
  const char *w = argv[1];
  way = !strcmp(w, "rows") ? rows : !strcmp(w, "diagonal") ? diagonal : bits;
  if (!strcmp(w, "threads")) { long c = sysconf(_SC_NPROCESSORS_ONLN); cores = c < 1 ? 1 : c > 64 ? 64 : (int)c; }
  readTexts(argv[2]);
  int runs = argc > 3 ? atoi(argv[3]) : 1;
  long long s = 0; double best = 1e30;
  for (int r = 0; r < runs; r++) { double t = now(); s = sumAll(); t = now() - t; if (t < best) best = t; }
  printf("texts: %d, pairs: %lld, total distance: %lld\n", count, (long long)count * (count - 1) / 2, s);
  printf("credits: edit distance after Levenshtein (1965), worked out a row at a time after Wagner and Fischer (1974); the benchmark after bddicken/languages and a chart by leostera (2026)\n");
  fprintf(stderr, "%s %.3f ms\n", w, best);
  return 0;
}
