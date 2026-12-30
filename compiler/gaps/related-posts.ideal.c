// The related-posts program by hand: plain C, one thread, no SIMD. The same
// algorithm as the Ters program and Blood's (jinyus/related_post_gen): the
// posts with each tag, a count for each post by those lists, the best five.
// Reads the compact JSON related-posts.ts writes: no escapes, fields in order.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>
typedef struct { const char *p; int n; } Str;
typedef struct { Str id, tags, whole; int t0, t1; } Post;
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }
static const char *at;
static void eat(const char *s) { size_t n = strlen(s); if (strncmp(at, s, n)) { fprintf(stderr, "not a list of posts\n"); exit(1); } at += n; }
static Str text(void) { eat("\""); Str s = { at, 0 }; while (*at != '"') { if (!*at || *at == '\\') exit(1); at++; } s.n = (int)(at - s.p); at++; return s; }
int main(int argc, char **argv) {
  FILE *f = fopen(argc > 1 ? argv[1] : "posts.json", "rb"); if (!f) return 1;
  fseek(f, 0, SEEK_END); long size = ftell(f); rewind(f);
  char *buf = malloc(size + 1); buf[fread(buf, 1, size, f)] = 0; fclose(f);
  double t0 = now();
  int n = 0, cap = 1024, m = 0, mcap = 4096, names = 0; Post *ps = malloc(cap * sizeof *ps); int *tag = malloc(mcap * sizeof *tag); Str name[4096];
  at = buf; eat("[");
  while (*at != ']') {
    if (n) eat(",");
    if (n == cap) ps = realloc(ps, (cap *= 2) * sizeof *ps);
    Post *p = &ps[n++]; p->whole.p = at; eat("{\"_id\":"); p->id = text(); eat(",\"title\":"); text(); eat(",\"tags\":"); p->tags.p = at; eat("["); p->t0 = m;
    while (*at != ']') {
      if (m > p->t0) eat(",");
      Str t = text(); int k = 0; while (k < names && (name[k].n != t.n || memcmp(name[k].p, t.p, t.n))) k++;
      if (k == names) { if (names == 4096) return 1; name[names++] = t; }
      if (m == mcap) tag = realloc(tag, (mcap *= 2) * sizeof *tag);
      tag[m++] = k;
    }
    at++; p->tags.n = (int)(at - p->tags.p); p->t1 = m; eat("}"); p->whole.n = (int)(at - p->whole.p);
  }
  double t1 = now();
  int *off = calloc(names + 1, sizeof *off), *with = malloc((m + 1) * sizeof *with), *fill = malloc((names + 1) * sizeof *fill), *best = malloc((n + 1) * 5 * sizeof *best);
  for (int k = 0; k < m; k++) off[tag[k] + 1]++;
  for (int k = 0; k < names; k++) off[k + 1] += off[k];
  memcpy(fill, off, names * sizeof *fill);
  for (int i = 0; i < n; i++) for (int k = ps[i].t0; k < ps[i].t1; k++) with[fill[tag[k]]++] = i;
  int *count = malloc((n + 1) * sizeof *count);
  for (int i = 0; i < n; i++) {
    memset(count, 0, n * sizeof *count);
    for (int k = ps[i].t0; k < ps[i].t1; k++) for (int w = off[tag[k]]; w < off[tag[k] + 1]; w++) count[with[w]]++;
    count[i] = 0;
    int c[5] = { 0 }, *b = best + i * 5; for (int k = 0; k < 5; k++) b[k] = -1;
    for (int j = 0; j < n; j++) if (count[j] > c[4]) { int k = 4; while (k > 0 && c[k - 1] < count[j]) { c[k] = c[k - 1]; b[k] = b[k - 1]; k--; } c[k] = count[j]; b[k] = j; }
  }
  double t2 = now();
  FILE *o = fopen(argc > 2 ? argv[2] : "related.json", "wb"); if (!o) return 1;
  fputc('[', o);
  for (int i = 0; i < n; i++) {
    if (i) fputc(',', o);
    fprintf(o, "{\"_id\":\"%.*s\",\"tags\":%.*s,\"related\":[", ps[i].id.n, ps[i].id.p, ps[i].tags.n, ps[i].tags.p);
    for (int k = 0; k < 5 && best[i * 5 + k] >= 0; k++) { Str w = ps[best[i * 5 + k]].whole; if (k) fputc(',', o); fwrite(w.p, 1, w.n, o); }
    fputs("]}", o);
  }
  fputc(']', o); fclose(o);
  if (getenv("STAGES")) fprintf(stderr, "read %.1f ms, related %.1f ms, write %.1f ms\n", t1 - t0, t2 - t1, now() - t2);
  return 0;
}
