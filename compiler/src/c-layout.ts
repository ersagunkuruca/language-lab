// Style and layout for a page on a native screen (C199d, NATIVE-APPS.md),
// in C so Android and iOS share it: a ters_host (c.ts `pageC`) that keeps
// the page as a tree, works out each element's style from the page's own
// style sheets (a subset of CSS: simple selectors, custom properties,
// prefers-color-scheme) and its style attribute, lays it out (block and
// inline flow, flex, grid, absolute positions, display: contents) and
// tells the platform's screen (`ters_ui`) where each box goes and how it
// looks. Text is measured by the platform. What isn't in the subset is
// left out: a page's look on a phone is close to a browser's, not equal.

import { PAGE_BASE } from "../../ters/src/lang/page-base.ts";

export const LAYOUT_C = String.raw`
// The page's screen (C199d): boxes and texts the platform draws where
// they're placed, painted and in the fonts given; it measures texts.
typedef struct ters_ui {
  void *ctx;
  void *(*box)(void *ctx, const char *tag, size_t n);
  void *(*text)(void *ctx, const char *s, size_t n);
  void (*set_text)(void *ctx, void *v, const char *s, size_t n);
  void (*set_value)(void *ctx, void *v, const char *s, size_t n);
  void (*append)(void *ctx, void *parent, void *kid);
  void (*clear)(void *ctx, void *v);
  void (*listen)(void *ctx, void *v, const char *event, size_t n, int handler);
  void (*gone)(void *ctx, void *v);
  void (*place)(void *ctx, void *v, double x, double y, double w, double h, int shown);
  void (*paint)(void *ctx, void *v, uint32_t bg, double radius, double border, uint32_t border_color);
  // line: a line's height, in the units of size.
  void (*font)(void *ctx, void *v, double size, int bold, uint32_t color, int align, double line);
  // A text's width and number of lines when it wraps at width.
  void (*measure)(void *ctx, const char *s, size_t n, double size, int bold, double width, double *w, int *lines);
  void (*page)(void *ctx, double w, double h, uint32_t bg);
  // A picture's (an svg's) shapes, drawn over its box and cut to it, in
  // the box's units from its top left (C199f): ops is a run of 1 x y (move
  // to), 2 x y (line to), 3 x1 y1 x2 y2 x y (curve to), 4 (close), and 5
  // fill stroke width dash gap join, which paints the shape so far (fill
  // and stroke ARGB, 0 for none; join 0 miter, 1 round, 2 bevel) and
  // starts the next, and 6 x y size colour anchor bold n then n UTF-8
  // bytes, a text (anchor 0 start, 1 middle, 2 end; x y its baseline);
  // and a canvas's marks (G2), each whole: 7 x y radius colour, a disk,
  // and 8 x y to-x to-y width colour, a line with flat ends.
  void (*draw)(void *ctx, void *v, const double *ops, size_t n);
  // Whether a box cuts what's inside it to its bounds, its corners
  // rounded (overflow: hidden; tumble's board, where pieces drop in from
  // above). May be null.
  void (*clip)(void *ctx, void *v, int on);
  // A box that scrolls what's inside it (overflow: auto or scroll; clip
  // was told 2), and how high what's inside is, padding and border in.
  // May be null.
  void (*scroll)(void *ctx, void *v, double inside);
  // A box's borders on single sides (border-bottom and the rest; top,
  // right, bottom, left wide), in colour, inside its box. May be null.
  void (*sides)(void *ctx, void *v, const double *wide, uint32_t colour);
  // A box's shape (clip-path: polygon; tumble's triangles and diamonds):
  // n points, x then y, in its box from its top left. Its paint is cut to
  // it; n 0 is its own box again. May be null.
  void (*outline)(void *ctx, void *v, const double *xy, size_t n);
  // Asking the person for a permission (L236b, "camera" and the rest): 1
  // yes, 0 no, -1 asked, answered later by ters_page_permission. May be
  // null: yes.
  int (*ask)(void *ctx, const char *what, size_t n);
  // A page's sound (C217): sound n started (on 1) or stopped, from the
  // microphone (mic 1) or the recording at address (the app's own file).
  // The rate it plays at, or 0 when it can't (ters_sound_say says why);
  // its audio thread then asks ters_sound_play for samples. May be null.
  double (*sound)(void *ctx, int n, int on, int mic, const char *address, size_t an);
  // The focus to box v (an input with autofocus, as a browser gives it
  // one once it is on the page: C298). May be null.
  void (*focus)(void *ctx, void *v);
  // Scrolling box v (null: the page) the least that shows top to bottom,
  // in v's own points from its top as if not scrolled: a box whose
  // attribute reveal was set, as a browser's scrollIntoView with block
  // nearest (C320b). May be null.
  void (*reveal)(void *ctx, void *v, double top, double bottom);
  // An input's hint, shown while it's empty (its placeholder; empty for
  // none: C320c). May be null.
  void (*hint)(void *ctx, void *v, const char *s, size_t n);
  // A canvas's frame (G29f1, GPU-DESKTOP.md): drawn on the GPU into box
  // v, a canvas of w by h units (its width and height), fitted to the box
  // as its marks are. The passes and their words are the page's only
  // during the call (ters_host's frame). May be null: nothing is drawn.
  void (*gpu)(void *ctx, void *v, double w, double h, const ters_pass *p, size_t n);
} ters_ui;

// A table's parts (C319): the table, a group of rows (thead, tbody,
// tfoot), a row and a cell.
enum { TL_BLOCK, TL_INLINE, TL_FLEX, TL_GRID, TL_CONTENTS, TL_NONE, TL_TABLE, TL_ROWS, TL_ROW, TL_CELL };
// A grid's column: 0 a px, 1 a fr at least b px (minmax(b, a fr)), 2 auto,
// 3 minmax(a px, b px).
typedef struct { int kind; double a, b; } tl_track;
typedef struct {
  int display, row, wrap, pos, align, bold, ncols, border_box, set_w, set_h, set_left, set_top, set_maxw, auto_ml, auto_mr;
  double gap_r, gap_c, pad[4], mar[4], radius, bw, w, h, maxw, left, top, size, line, aspect, wpct;
  uint32_t bg, color, bc;
  // A picture's paint, which its shapes inherit.
  uint32_t fill, stroke; double sw, fop, sop, dash[2]; int join, pe; // pe: pointer-events, 0 visiblePainted, 1 stroke, 2 fill, 3 all, 4 none
  tl_track cols[12];
  // repeat(auto-fit or auto-fill, track): as many of rep as fit (C319),
  // 1 auto-fit (empty ones dropped), 2 auto-fill.
  int rep_auto; tl_track rep;
  // white-space: nowrap (inherited); a table's border-spacing, 0 when its
  // borders collapse.
  int nowrap; double bspace;
  // word-break: break-all or overflow-wrap: anywhere (inherited): a word
  // may break anywhere, so its narrowest is a letter's.
  int breakall;
  // An animation: its keyframes' name, duration and delay in ms.
  char anim[32]; double adur, adelay;
  int clip;
  // min-height, as a border box (a set height wins over it, as here no
  // page sets both).
  int set_minh, set_maxh; double minh, maxh;
  // The font it is in (font: inherit).
  double up_size, up_line; int up_bold;
  // Borders on single sides (top, right, bottom, left), and their colour:
  // laid out as padding is, drawn by ters_ui's sides.
  double side[4]; uint32_t sidec;
  // As a flex item: flex-grow, flex-shrink 0 (fixed), flex-basis (set);
  // as a flex box, align-items: 0 stretch, 1 start, 2 center, 3 end.
  double grow, basis; int fixed, set_basis, items;
  // clip-path: polygon(...): each point's x and y, and whether each is in
  // % of the box.
  int npoly; double poly[12][4];
} tl_css;
typedef struct tl_n {
  char *tag, *s, *id, *cls, *style, **ak, **av;
  struct tl_n *parent, **kids;
  int nk, ck, na;
  // A picture's shapes as last drawn, and where they are drawn (scale,
  // then offset); a shape's ops in its picture's; the pointer events a
  // picture's shapes listen for (the screen sees only the picture).
  double *drawn; size_t ndrawn, op0, op1; double fit[3];
  // A canvas's marks as the page last painted them (ters_host's marks).
  double *mk; size_t nmk; char *mkt;
  char **pev; int *ph, np;
  void *view;
  tl_css c;
  double x, y, w, h;
  // What the screen was last told, so only changes are told again; and a
  // text's last measure.
  double sent_place[5], sent_paint[4], sent_font[5], m_size, m_width, m_w;
  int sent, m_bold, m_lines, measured, sent_clip;
  // A text's longest word's width (tl_min), and the font it was measured in.
  double lo_w, lo_size; int lo_bold, lo_ok;
  // Whether the pointer is over it or a box inside it (:hover, C298).
  int hover;
  // How high what's inside it is (its height as nothing held it), and what
  // the screen was told of it, for a box that scrolls.
  double inside, sent_inside, sent_side[5], sent_outline[25];
  // The animation running on it (C199f): its name, when it started (ms),
  // whether it ended, and what it does to the box now (moved by ax, ay,
  // scaled by as round its middle, opacity ao).
  char an[32]; double a0, ax, ay, as, ao; int aend;
  // Its style as the sheet gives it (C300), kept while what it was worked
  // out from is the same: the hash of that (sig), of the style (cs_h), and
  // of what selectors see of it and the boxes round it (chain).
  tl_css cs; uint64_t sig, cs_h, chain;
  // How far right and down it and the absolutely placed boxes in it
  // reach, against the box it is placed in (tl_reaches).
  double rr[2];
  // What changed since its style was last worked out (TL_DIRTY: what
  // selectors see of it, TL_RENEW: drawn again, TL_KIDS: its children),
  // and whether anything did below it (tl_dirty).
  int dirt, below;
  // Laid out again (C300c): lay when its style, children or text changed
  // since the last layout, lay_sub when it or any box below it did; what
  // the last layout gave it (l_done, for l_avail: its size and inside),
  // its top and bottom margins as its children collapse them (cm), how far its
  // children reach (ki); an_sub when it or a box below it has an
  // animation (an_kids, below it); relaid when this layout placed its
  // children again (laid out at another width, or display: contents
  // opened up by the box round it).
  int lay, lay_sub, l_done, c_done, r_done, an_sub, an_kids, s_me, relaid, l_basis;
  double l_avail, l_w, l_h, l_inside, cm[2], ki[2];
} tl_n;
#define TL_DIRTY 1
// Built with TL_FRESH, every layout walks every box, as before C300c
// (c-page-folders.test.ts checks the two agree).
#ifdef TL_FRESH
#define TL_KEEP 0
#else
#define TL_KEEP 1
#endif
#define TL_RENEW 2
#define TL_KIDS 4
// Whether a text or the boxes' children changed since the last layout, so
// the style sheets are gathered again (C300).
static int tl_texts_changed = 1;
// The sheet read again at the next layout (a window gone dark, or as wide
// as a media query's width says otherwise), and whether it has any.
static int tl_reread, tl_media_w;
static void tl_dirty(tl_n *e, int how) { e->dirt |= how; for (tl_n *a = e->parent; a && !a->below; a = a->parent) a->below = 1; }

static ters_ui *tl_ui;
static tl_n *tl_root;
static double tl_width = 360;
// The window's height, for vh (0 when the screen doesn't say, as a
// phone's scroll has no end: 100vh is then 640, a phone's).
static double tl_height;
static int tl_dark;
static char *tl_sheet;
static size_t tl_sheet_n;
// The sheet's @keyframes: each name's from and to declarations.
typedef struct { char name[32]; const char *from, *from_e, *to, *to_e; } tl_kf;
static tl_kf *tl_kfs;
static int tl_nkf;
static tl_kf *tl_kf_of(const char *name) { for (int i = tl_nkf; i-- > 0;) if (!strcmp(tl_kfs[i].name, name)) return &tl_kfs[i]; return 0; }
// The clock animations run on, in ms (a test's own when tl_fake >= 0).
static double tl_fake = -1;
static double tl_ms(void) { if (tl_fake >= 0) return tl_fake; struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }

// Whether e is a picture: an svg, or a canvas (G2), whose marks are its
// shapes.
static int tl_pic(tl_n *e) { return e->tag && ((e->tag[0] == 's' && !strcmp(e->tag, "svg")) || (e->tag[0] == 'c' && !strcmp(e->tag, "canvas"))); }
static char *tl_dup(const char *s, size_t n) { char *r = malloc(n + 1); memcpy(r, s, n); r[n] = 0; return r; }
static void *tl_element(void *c, const char *tag, size_t n) {
  (void)c;
  tl_n *e = calloc(1, sizeof *e);
  e->tag = tl_dup(tag, n);
  // A canvas is a picture to the screen (G2): its marks are drawn as a
  // picture's shapes are.
  e->view = tl_pic(e) ? tl_ui->box(tl_ui->ctx, "svg", 3) : tl_ui->box(tl_ui->ctx, tag, n);
  return e;
}
// The box whose reveal was set last, scrolled to once laid out (C320b).
static tl_n *tl_revealing;
static void *tl_text(void *c, const char *s, size_t n) {
  (void)c;
  tl_n *e = calloc(1, sizeof *e);
  e->s = tl_dup(s, n);
  e->view = tl_ui->text(tl_ui->ctx, s, n);
  return e;
}
static void tl_set_text(void *c, void *x, const char *s, size_t n) { (void)c; tl_n *e = x; free(e->s); e->s = tl_dup(s, n); e->measured = 0; e->lo_ok = 0; tl_texts_changed = 1; if (e->parent) tl_dirty(e->parent, TL_DIRTY); tl_ui->set_text(tl_ui->ctx, e->view, s, n); }
static void tl_set_attribute(void *c, void *x, const char *k, size_t kn, const char *v, size_t vn) {
  (void)c; tl_n *e = x;
  tl_dirty(e, TL_DIRTY);
  if (kn == 9 && !memcmp(k, "autofocus", 9) && tl_ui->focus) tl_ui->focus(tl_ui->ctx, e->view);
  if (kn == 6 && !memcmp(k, "reveal", 6) && !(vn == 5 && !memcmp(v, "false", 5))) tl_revealing = e;
  if (kn == 11 && !memcmp(k, "placeholder", 11) && tl_ui->hint) tl_ui->hint(tl_ui->ctx, e->view, v, vn);
  char **at = kn == 2 && !memcmp(k, "id", 2) ? &e->id : kn == 5 && !memcmp(k, "class", 5) ? &e->cls : kn == 5 && !memcmp(k, "style", 5) ? &e->style : 0;
  if (at) { free(*at); *at = tl_dup(v, vn); }
  else if (kn == 5 && !memcmp(k, "value", 5)) tl_ui->set_value(tl_ui->ctx, e->view, v, vn);
  else {
    // Any other attribute, kept for pictures (d, cx, viewBox, fill …).
    int j = 0; while (j < e->na && (strlen(e->ak[j]) != kn || memcmp(e->ak[j], k, kn))) j++;
    if (j == e->na) { e->ak = realloc(e->ak, sizeof *e->ak * (size_t)(e->na + 1)); e->av = realloc(e->av, sizeof *e->av * (size_t)(e->na + 1)); e->ak[j] = tl_dup(k, kn); e->av[j] = 0; e->na++; }
    free(e->av[j]); e->av[j] = tl_dup(v, vn);
  }
}
static const char *tl_attr(tl_n *e, const char *k) { for (int j = 0; j < e->na; j++) if (!strcmp(e->ak[j], k)) return e->av[j]; return 0; }
static void tl_remove_attribute(void *c, void *x, const char *k, size_t kn) {
  (void)c; tl_n *e = x;
  tl_dirty(e, TL_DIRTY);
  char **at = kn == 2 && !memcmp(k, "id", 2) ? &e->id : kn == 5 && !memcmp(k, "class", 5) ? &e->cls : kn == 5 && !memcmp(k, "style", 5) ? &e->style : 0;
  if (at) { free(*at); *at = 0; }
  if (kn == 11 && !memcmp(k, "placeholder", 11) && tl_ui->hint) tl_ui->hint(tl_ui->ctx, e->view, "", 0);
  for (int j = 0; j < e->na; j++) if (strlen(e->ak[j]) == kn && !memcmp(e->ak[j], k, kn)) { free(e->ak[j]); free(e->av[j]); e->ak[j] = e->ak[e->na - 1]; e->av[j] = e->av[e->na - 1]; e->na--; break; }
}
static void tl_append(void *c, void *p, void *k) {
  (void)c; tl_n *e = p, *x = k;
  if (e->nk == e->ck) { e->ck = e->ck ? 2 * e->ck : 4; e->kids = realloc(e->kids, sizeof *e->kids * (size_t)e->ck); }
  e->kids[e->nk++] = x;
  x->parent = e;
  tl_dirty(e, TL_DIRTY | TL_KIDS); tl_texts_changed = 1;
  tl_ui->append(tl_ui->ctx, e->view, x->view);
}
static void tl_clear(void *c, void *p) { (void)c; tl_n *e = p; for (int j = 0; j < e->nk; j++) if (e->kids[j]->parent == e) e->kids[j]->parent = 0; e->nk = 0; tl_dirty(e, TL_DIRTY | TL_KIDS); tl_texts_changed = 1; tl_ui->clear(tl_ui->ctx, e->view); }
static void tl_listen(void *c, void *x, const char *ev, size_t n, int h) {
  (void)c; tl_n *e = x;
  // Pointer events in a picture are found here, by what's drawn where
  // (ters_ui_pointer), since its shapes have no views of their own.
  int mine = n == 12 && !memcmp(ev, "animationend", 12);
  if ((n > 7 && !memcmp(ev, "pointer", 7)) || mine) {
    int j = 0; while (j < e->np && (strlen(e->pev[j]) != n || memcmp(e->pev[j], ev, n))) j++;
    if (j == e->np) { e->pev = realloc(e->pev, sizeof *e->pev * (size_t)(e->np + 1)); e->ph = realloc(e->ph, sizeof *e->ph * (size_t)(e->np + 1)); e->pev[j] = tl_dup(ev, n); e->np++; }
    e->ph[j] = h;
  }
  // The screen too: a box outside a picture hears its own (tumble's taps).
  // Animations run here, so their ends are told here (tl_moving).
  if (!mine) tl_ui->listen(tl_ui->ctx, e->view, ev, n, h);
}
static void tl_gone(void *c, void *x) {
  (void)c; tl_n *e = x;
  if (tl_revealing == e) tl_revealing = 0;
  tl_ui->gone(tl_ui->ctx, e->view);
  for (int j = 0; j < e->na; j++) { free(e->ak[j]); free(e->av[j]); }
  for (int j = 0; j < e->np; j++) free(e->pev[j]);
  free(e->ak); free(e->av); free(e->drawn); free(e->pev); free(e->ph); free(e->mk); free(e->mkt);
  free(e->tag); free(e->s); free(e->id); free(e->cls); free(e->style); free(e->kids); free(e);
}

// ---- Values.
static const char *tl_ws(const char *p, const char *e) { while (p < e && (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r')) p++; return p; }
static int tl_hex(int c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1; }
// A colour at p (#rgb, #rrggbb, rgb(), rgba(), a few names), as ARGB;
// 0 for none or transparent, 1 when it isn't one.
static uint32_t tl_colour(const char *p, const char *e) {
  p = tl_ws(p, e);
  size_t n = (size_t)(e - p);
  if (n && *p == '#') {
    int d[8], k = 0;
    for (const char *q = p + 1; q < e && k < 8 && tl_hex(*q) >= 0; q++) d[k++] = tl_hex(*q);
    if (k == 3) return 0xFF000000u | (uint32_t)(d[0] * 17) << 16 | (uint32_t)(d[1] * 17) << 8 | (uint32_t)(d[2] * 17);
    if (k == 6) return 0xFF000000u | (uint32_t)(d[0] << 4 | d[1]) << 16 | (uint32_t)(d[2] << 4 | d[3]) << 8 | (uint32_t)(d[4] << 4 | d[5]);
    return 1;
  }
  if (n >= 4 && !memcmp(p, "rgb", 3)) {
    double v[4] = { 0, 0, 0, 1 }; int k = 0;
    const char *q = memchr(p, '(', n);
    while (q && q < e && k < 4) { q++; char *end; double x = strtod(q, &end); if (end == q) break; v[k++] = x; q = end; while (q < e && *q != ',' && *q != ' ' && *q != '/' && *q != ')') q++; if (q < e && *q == ')') break; }
    return (uint32_t)(v[3] * 255 + 0.5) << 24 | (uint32_t)v[0] << 16 | (uint32_t)v[1] << 8 | (uint32_t)v[2];
  }
  if (n >= 5 && !memcmp(p, "white", 5)) return 0xFFFFFFFFu;
  if (n >= 5 && !memcmp(p, "black", 5)) return 0xFF000000u;
  if (n >= 11 && !memcmp(p, "transparent", 11)) return 0;
  if (n >= 4 && !memcmp(p, "none", 4)) return 0;
  // color-mix(in srgb, a N%, b): N% of a and the rest of b, channel by
  // channel, their alphas too (C319); b's share when a has none given.
  if (n >= 10 && !memcmp(p, "color-mix(", 10)) {
    const char *q = memchr(p, ',', n); if (!q) return 1;
    const char *parts[2] = { q + 1, 0 }, *ends[2] = { 0, 0 }; int depth = 0;
    for (const char *z = q + 1; z < e; z++) {
      if (*z == '(') depth++;
      else if (*z == ')') { if (!depth) { if (parts[1]) ends[1] = z; else ends[0] = z; break; } depth--; }
      else if (*z == ',' && !depth && !parts[1]) { ends[0] = z; parts[1] = z + 1; }
    }
    if (!parts[1] || !ends[1]) return 1;
    double pc[2] = { -1, -1 };
    for (int k = 0; k < 2; k++) {
      // Its percentage: a number with % after the colour.
      for (const char *z = ends[k] - 1; z > parts[k]; z--) if (*z == '%') { const char *b = z; while (b > parts[k] && ((b[-1] >= '0' && b[-1] <= '9') || b[-1] == '.')) b--; if (b > parts[k] && b[-1] == ' ') { pc[k] = strtod(b, 0); ends[k] = b; } break; }
    }
    uint32_t a = tl_colour(parts[0], ends[0]), b = tl_colour(parts[1], ends[1]);
    if (a == 1 || b == 1) return a == 1 ? b : a;
    double t = pc[0] >= 0 ? pc[0] / 100 : pc[1] >= 0 ? 1 - pc[1] / 100 : 0.5;
    // Premultiplied, as CSS mixes.
    double aa = (a >> 24) / 255.0 * t, ba = (b >> 24) / 255.0 * (1 - t), al = aa + ba;
    if (al <= 0) return 0;
    uint32_t out = (uint32_t)(al * 255 + 0.5) << 24;
    for (int sh = 0; sh < 24; sh += 8) out |= (uint32_t)((((a >> sh) & 255) * aa + ((b >> sh) & 255) * ba) / al + 0.5) << sh;
    return out;
  }
  return 1;
}
// A length at p, in px; em against size. Sets *ok to 0 when it isn't one.
static double tl_len(const char *p, const char *e, double size, int *ok, const char **after) {
  p = tl_ws(p, e);
  // calc(a + b - c …) of lengths (C320a): a pane as high as the window
  // less its bars, calc(100vh - 80px).
  if (e - p >= 5 && !memcmp(p, "calc(", 5)) {
    const char *q = p + 5; double sum = 0; int sign = 1;
    for (;;) {
      int o = 1; const char *a; double x = tl_len(q, e, size, &o, &a);
      if (o != 1) { *ok = 0; if (after) *after = p; return 0; }
      sum += sign * x; q = tl_ws(a, e);
      if (q < e && *q == ')') { q++; break; }
      if (q < e && (*q == '+' || *q == '-')) { sign = *q == '-' ? -1 : 1; q++; continue; }
      *ok = 0; if (after) *after = p; return 0;
    }
    *ok = 1; if (after) *after = q;
    return sum;
  }
  char *end;
  double x = strtod(p, &end);
  if (end == p) { *ok = 0; if (after) *after = p; return 0; }
  const char *u = end;
  double r = x;
  if (u + 2 <= e && !memcmp(u, "px", 2)) u += 2;
  else if (u + 3 <= e && !memcmp(u, "rem", 3)) { r = x * 16; u += 3; }
  else if (u + 2 <= e && !memcmp(u, "em", 2)) { r = x * size; u += 2; }
  // vh and vw (dvh, svh, lvh the same: a window's bars don't come and go).
  else if (u + 2 <= e && !memcmp(u, "vh", 2)) { r = x * (tl_height > 0 ? tl_height : 640) / 100; u += 2; }
  else if (u + 3 <= e && u[1] == 'v' && u[2] == 'h' && (*u == 'd' || *u == 's' || *u == 'l')) { r = x * (tl_height > 0 ? tl_height : 640) / 100; u += 3; }
  else if (u + 2 <= e && !memcmp(u, "vw", 2)) { r = x * tl_width / 100; u += 2; }
  else if (u < e && *u == '%') { *ok = 2; u++; }
  *ok = *ok == 2 ? 2 : 1;
  if (after) *after = u;
  return r;
}

// ---- The style sheet: rules of simple selectors.
// A compound selector: a tag, an #id and .classes.
typedef struct { char tag[24], id[40], cls[4][40]; int ncls, pseudo; } tl_sel;
// A rule's selector: its last compound in tag, id and cls, and the ones
// before it, nearest first, each with its combinator: ' ' (inside) or '>'
// (just inside).
typedef struct { char tag[24], id[40], cls[4][40]; int ncls, pseudo, spec, order, nup; tl_sel up[3]; char comb[3]; const char *decl, *end; } tl_rule;
static tl_rule *tl_rules;
static int tl_nrules;
// The pseudo-classes this engine reads, as bits (pig's #tally:empty and
// .line:last-child): what an element is among its parent's; and :hover,
// the pointer over it (C298).
enum { TL_EMPTY = 1, TL_FIRST = 2, TL_LAST = 4, TL_HOVER = 8 };
// One compound from a to b into s, its specificity added; 0 if it isn't
// one this engine reads (another pseudo-class, an attribute).
static int tl_compound(const char *a, const char *b, char *tag, char *id, char (*cls)[40], int *ncls, int *pseudo, int *spec) {
  for (const char *x = a; x < b;) {
    if (*x == ':') {
      const char *y = x + 1; while (y < b && *y != '#' && *y != '.' && *y != ':' && *y != '[') y++;
      size_t n = (size_t)(y - x);
      if (n == 6 && !memcmp(x, ":empty", 6)) *pseudo |= TL_EMPTY;
      else if (n == 12 && !memcmp(x, ":first-child", 12)) *pseudo |= TL_FIRST;
      else if (n == 11 && !memcmp(x, ":last-child", 11)) *pseudo |= TL_LAST;
      else if (n == 6 && !memcmp(x, ":hover", 6)) *pseudo |= TL_HOVER;
      else return 0;
      *spec += 10; x = y; continue;
    }
    char kind = (*x == '#' || *x == '.') ? *x++ : 't';
    const char *y = x; while (y < b && *y != '#' && *y != '.' && *y != ':' && *y != '[') y++;
    size_t n = (size_t)(y - x);
    if (y < b && *y == '[') return 0;
    if (kind == 't' && n < 24) { memcpy(tag, x, n); tag[n] = 0; *spec += *x == '*' ? 0 : 1; }
    else if (kind == '#' && n < 40) { memcpy(id, x, n); id[n] = 0; *spec += 100; }
    else if (kind == '.' && n < 40 && *ncls < 4) { memcpy(cls[*ncls], x, n); cls[(*ncls)++][n] = 0; *spec += 10; }
    else return 0;
    x = y;
  }
  return 1;
}
// The sheet a page has before its own (ters/src/lang/page-base.ts).
static const char *tl_base = ${JSON.stringify(PAGE_BASE)};
// Inside :where(…), whose selectors weigh nothing (the page's base sheet).
static int tl_light;
static void tl_add(const char *sel, const char *se, const char *d, const char *de, int order) {
  // Each selector of the list: compounds joined by ' ' or '>' (:root is
  // the page's root; :where(list) is list with no weight; any other :, [
  // or + ~, left out).
  const char *p = sel;
  while (p < se) {
    const char *q = p; int depth = 0;
    while (q < se && (*q != ',' || depth)) { if (*q == '(') depth++; else if (*q == ')') depth--; q++; }
    const char *a = tl_ws(p, q), *b = q; while (b > a && (b[-1] == ' ' || b[-1] == '\n')) b--;
    if (b - a > 8 && !memcmp(a, ":where(", 7) && b[-1] == ')') { int was = tl_light; tl_light = 1; tl_add(a + 7, b - 1, d, de, order); tl_light = was; p = q + 1; continue; }
    tl_rule r; memset(&r, 0, sizeof r); r.decl = d; r.end = de; r.order = order;
    int ok = a < b;
    if (b - a == 5 && !memcmp(a, ":root", 5)) { strcpy(r.tag, ":root"); r.spec = 10; }
    else {
      // The compounds, left to right, and the combinator before each.
      const char *ca[4], *cb[4]; char cc[4]; int nc = 0; char next = ' ';
      for (const char *x = a; x < b && ok;) {
        while (x < b && (*x == ' ' || *x == '\n' || *x == '>' || *x == '+' || *x == '~')) { if (*x == '>') next = '>'; else if (*x == '+' || *x == '~') ok = 0; x++; }
        if (x >= b) break;
        const char *y = x; while (y < b && *y != ' ' && *y != '\n' && *y != '>' && *y != '+' && *y != '~') y++;
        if (nc == 4) { ok = 0; break; }
        ca[nc] = x; cb[nc] = y; cc[nc++] = next; next = ' ';
        x = y;
      }
      if (ok && nc) {
        ok = tl_compound(ca[nc - 1], cb[nc - 1], r.tag, r.id, r.cls, &r.ncls, &r.pseudo, &r.spec);
        for (int i = nc - 2; ok && i >= 0; i--) {
          tl_sel *u = &r.up[r.nup]; r.comb[r.nup++] = cc[i + 1];
          ok = tl_compound(ca[i], cb[i], u->tag, u->id, u->cls, &u->ncls, &u->pseudo, &r.spec);
        }
      } else ok = 0;
    }
    if (tl_light) r.spec = 0;
    if (ok) { tl_rules = realloc(tl_rules, sizeof *tl_rules * (size_t)(tl_nrules + 1)); tl_rules[tl_nrules++] = r; }
    p = q + 1;
  }
}
static void tl_parse(const char *p, const char *e, int *order) {
  while ((p = tl_ws(p, e)) < e) {
    if (*p == '@' && e - p > 10 && !memcmp(p, "@keyframes", 10)) {
      // @keyframes name { from { … } to { … } } (0% and 100% too).
      const char *o = memchr(p, '{', (size_t)(e - p));
      if (!o) return;
      const char *a = tl_ws(p + 10, o), *b = o; while (b > a && b[-1] == ' ') b--;
      tl_kf k; memset(&k, 0, sizeof k);
      if (b - a < 32) memcpy(k.name, a, (size_t)(b - a));
      const char *c = o + 1;
      for (;;) {
        c = tl_ws(c, e);
        if (c >= e || *c == '}') break;
        const char *ko = memchr(c, '{', (size_t)(e - c)); if (!ko) return;
        const char *kc = memchr(ko, '}', (size_t)(e - ko)); if (!kc) return;
        if (!memcmp(c, "from", 4) || !memcmp(c, "0%", 2)) k.from = ko + 1, k.from_e = kc;
        else if (!memcmp(c, "to", 2) || !memcmp(c, "100%", 4)) k.to = ko + 1, k.to_e = kc;
        c = kc + 1;
      }
      tl_kfs = realloc(tl_kfs, sizeof *tl_kfs * (size_t)(tl_nkf + 1)); tl_kfs[tl_nkf++] = k;
      p = c < e ? c + 1 : e;
      continue;
    }
    if (*p == '@') {
      // @media (prefers-color-scheme: dark) { … }: its rules when dark.
      const char *o = memchr(p, '{', (size_t)(e - p));
      if (!o) return;
      // And (max-width: N) or (min-width: N), against the window (C319),
      // which then reads the sheet again when its width changes.
      int dark = 0, light = 0, holds = 1, scheme = 0;
      for (const char *q = p; q + 4 < o; q++) { if (!memcmp(q, "dark", 4)) dark = 1; if (q + 5 <= o && !memcmp(q, "light", 5)) light = 1; }
      scheme = dark || light;
      for (const char *q = p; q + 10 < o; q++) {
        int mx = !memcmp(q, "max-width:", 10), mn = q + 10 < o && !memcmp(q, "min-width:", 10);
        if (!mx && !mn) continue;
        int ok = 1; double x = tl_len(q + 10, o, 16, &ok, 0);
        tl_media_w = 1;
        if (ok == 1 && (mx ? tl_width > x : tl_width < x)) holds = 0;
      }
      int depth = 1; const char *c = o + 1;
      while (c < e && depth) { if (*c == '{') depth++; else if (*c == '}') depth--; c++; }
      if (holds && (!scheme || (dark && tl_dark) || (light && !tl_dark))) tl_parse(o + 1, c - 1, order);
      p = c;
      continue;
    }
    const char *o = memchr(p, '{', (size_t)(e - p));
    if (!o) return;
    const char *c = memchr(o, '}', (size_t)(e - o));
    if (!c) return;
    tl_add(p, o, o + 1, c, (*order)++);
    p = c + 1;
  }
}
static int tl_word(const char *list, const char *w) {
  if (!list) return 0;
  size_t n = strlen(w);
  for (const char *p = list; *p;) {
    while (*p == ' ') p++;
    const char *q = p; while (*q && *q != ' ') q++;
    if ((size_t)(q - p) == n && !memcmp(p, w, n)) return 1;
    p = q;
  }
  return 0;
}
static int tl_is(const char *tag, const char *id, char (*cls)[40], int ncls, int pseudo, tl_n *e) {
  if (!e || !e->tag) return 0;
  if (tag[0] && strcmp(tag, "*") && strcmp(tag, e->tag)) return 0;
  if (id[0] && (!e->id || strcmp(id, e->id))) return 0;
  for (int j = 0; j < ncls; j++) if (!tl_word(e->cls, cls[j])) return 0;
  if ((pseudo & TL_HOVER) && !e->hover) return 0;
  // :empty, no element and no text in it (an empty text is none, as
  // Chromium has pig's #tally); :first-child and :last-child among the
  // parent's elements.
  if (pseudo & TL_EMPTY) {
    if (e->s && *e->s) return 0;
    for (int j = 0; j < e->nk; j++) if (e->kids[j]->tag || (e->kids[j]->s && *e->kids[j]->s)) return 0;
  }
  if (pseudo & (TL_FIRST | TL_LAST)) {
    tl_n *up = e->parent; if (!up) return 0;
    if (pseudo & TL_FIRST) { int j = 0; while (j < up->nk && !up->kids[j]->tag) j++; if (j == up->nk || up->kids[j] != e) return 0; }
    if (pseudo & TL_LAST) { int j = up->nk - 1; while (j >= 0 && !up->kids[j]->tag) j--; if (j < 0 || up->kids[j] != e) return 0; }
  }
  return 1;
}
// Whether the compounds before r's last, from the i-th, match e's
// ancestors from up (e's parent) outwards.
static int tl_above(tl_rule *r, int i, tl_n *up) {
  if (i == r->nup) return 1;
  tl_sel *s = &r->up[i];
  for (tl_n *a = up; a && a->tag; a = a->parent) {
    if (tl_is(s->tag, s->id, s->cls, s->ncls, s->pseudo, a) && tl_above(r, i + 1, a->parent)) return 1;
    if (r->comb[i] == '>') return 0;
  }
  return 0;
}
static int tl_matches(tl_rule *r, tl_n *e, int root) {
  if (!strcmp(r->tag, ":root")) return root;
  return tl_is(r->tag, r->id, r->cls, r->ncls, r->pseudo, e) && tl_above(r, 0, e->parent);
}

// ---- Custom properties: :root's, as the sheet sets them.
static char *tl_var(const char *name, size_t n) {
  char *found = 0;
  for (int i = 0; i < tl_nrules; i++) {
    if (strcmp(tl_rules[i].tag, ":root")) continue;
    for (const char *p = tl_rules[i].decl; p < tl_rules[i].end;) {
      const char *s = memchr(p, ';', (size_t)(tl_rules[i].end - p)); if (!s) s = tl_rules[i].end;
      const char *a = tl_ws(p, s), *colon = memchr(a, ':', (size_t)(s - a));
      if (colon && (size_t)(colon - a) == n && !memcmp(a, name, n)) { free(found); const char *v = tl_ws(colon + 1, s), *z = s; while (z > v && z[-1] == ' ') z--; found = tl_dup(v, (size_t)(z - v)); }
      p = s + 1;
    }
  }
  return found;
}
// A custom property set in the style attribute of el or a box round it
// (tumble's --dx), else :root's.
static char *tl_evar(tl_n *el, const char *name, size_t n) {
  for (tl_n *a = el; a; a = a->parent) {
    if (!a->style) continue;
    char *found = 0; const char *end = a->style + strlen(a->style);
    for (const char *p = a->style; p < end;) {
      const char *s = memchr(p, ';', (size_t)(end - p)); if (!s) s = end;
      const char *b = tl_ws(p, s), *colon = memchr(b, ':', (size_t)(s - b));
      if (colon && (size_t)(colon - b) == n && !memcmp(b, name, n)) { free(found); const char *v = tl_ws(colon + 1, s), *z = s; while (z > v && z[-1] == ' ') z--; found = tl_dup(v, (size_t)(z - v)); }
      p = s + 1;
    }
    if (found) return found;
  }
  return tl_var(name, n);
}
static tl_n *tl_vars_of;
// v with each var(--x) replaced by its value.
static char *tl_resolve(const char *v, const char *e) {
  size_t cap = (size_t)(e - v) + 64, k = 0; char *out = malloc(cap);
  for (const char *p = v; p < e;) {
    if (e - p > 6 && !memcmp(p, "var(--", 6)) {
      const char *a = p + 4, *b = a; while (b < e && *b != ')' && *b != ',') b++;
      char *x = tl_vars_of ? tl_evar(tl_vars_of, a, (size_t)(b - a)) : tl_var(a, (size_t)(b - a));
      const char *z = b; int depth = 1; while (z < e && depth) { if (*z == '(') depth++; else if (*z == ')') depth--; z++; }
      if (!x && *b == ',') x = tl_dup(b + 1, (size_t)(z - 1 - (b + 1)));
      if (x) { size_t m = strlen(x); while (k + m + 1 > cap) cap *= 2, out = realloc(out, cap); memcpy(out + k, x, m); k += m; free(x); }
      p = z;
    } else { if (k + 2 > cap) cap *= 2, out = realloc(out, cap); out[k++] = *p++; }
  }
  out[k] = 0;
  return out;
}

// A grid's track at *p, *p moved past it: a length, Nfr, auto,
// min-content or max-content (as auto), or minmax(min, max) (C319).
static tl_track tl_track_at(const char **pp, const char *e, double size) {
  const char *p = tl_ws(*pp, e);
  tl_track t = { 2, 0, 0 };
  if (e - p >= 7 && !memcmp(p, "minmax(", 7)) {
    const char *a; int o2 = 1; double lo = tl_len(p + 7, e, size, &o2, &a);
    if (!o2) lo = 0;
    a = tl_ws(a, e);
    while (a < e && *a != ',' && *a != ')') a++;
    if (a < e && *a == ',') a++;
    a = tl_ws(a, e);
    char *z; double x = strtod(a, &z);
    if (z > a && z < e && *z == 'f') t.kind = 1, t.a = x, t.b = lo;
    else { int o3 = 1; double hi = tl_len(a, e, size, &o3, 0); t.kind = o3 == 1 ? 3 : 2; t.a = lo; t.b = hi; }
    p = memchr(p, ')', (size_t)(e - p)); p = p ? p + 1 : e;
  } else {
    char *z; double x = strtod(p, &z);
    if (z > p && z < e && *z == 'f') { t.kind = 1; t.a = x; p = z + 2; }
    else if (z > p) { int o2 = 1; const char *a; t.a = tl_len(p, e, size, &o2, &a); t.kind = o2 == 1 ? 0 : 2; p = a > p ? a : p + 1; }
    while (p < e && *p != ' ' && *p != ')') p++;
  }
  *pp = p;
  return t;
}
// One declaration into c.
static void tl_box4(double *to, const char *v, const char *e, double size, int *auto_l, int *auto_r) {
  double x[4]; int n = 0, au[4] = { 0 };
  const char *p = v;
  while (n < 4 && (p = tl_ws(p, e)) < e) {
    if (e - p >= 4 && !memcmp(p, "auto", 4)) { au[n] = 1; x[n++] = 0; p += 4; continue; }
    int ok = 1; const char *after; double l = tl_len(p, e, size, &ok, &after);
    if (!ok) break;
    x[n++] = l; p = after;
  }
  if (!n) return;
  int t = 0, r = n > 1 ? 1 : 0, b = n > 2 ? 2 : 0, l = n > 3 ? 3 : r;
  to[0] = x[t]; to[1] = x[r]; to[2] = x[b]; to[3] = x[l];
  if (auto_l) { *auto_r = au[r]; *auto_l = au[l]; }
}
static void tl_decl(tl_css *c, const char *k, size_t kn, const char *v, const char *e) {
#define TL_IS(s) (kn == sizeof s - 1 && !memcmp(k, s, kn))
#define TL_V(s) ((size_t)(e - v) >= sizeof s - 1 && !memcmp(v, s, sizeof s - 1))
  int ok = 1;
  if (TL_IS("display")) c->display = TL_V("none") ? TL_NONE : TL_V("flex") || TL_V("inline-flex") ? TL_FLEX : TL_V("grid") ? TL_GRID : TL_V("contents") ? TL_CONTENTS : TL_V("table-row-group") || TL_V("table-header-group") || TL_V("table-footer-group") ? TL_ROWS : TL_V("table-row") ? TL_ROW : TL_V("table-cell") ? TL_CELL : TL_V("table") ? TL_TABLE : TL_V("inline") ? TL_INLINE : TL_BLOCK, c->row = c->display == TL_FLEX ? 1 : c->row;
  else if (TL_IS("flex-direction")) c->row = !TL_V("column");
  else if (TL_IS("flex-wrap")) c->wrap = TL_V("wrap");
  else if (TL_IS("align-items")) c->items = TL_V("center") ? 2 : TL_V("flex-start") || TL_V("start") ? 1 : TL_V("flex-end") || TL_V("end") ? 3 : 0;
  else if (TL_IS("flex-grow")) c->grow = strtod(v, 0);
  else if (TL_IS("flex-shrink")) c->fixed = strtod(v, 0) == 0;
  else if (TL_IS("flex-basis")) { double x = tl_len(v, e, c->size, &ok, 0); c->set_basis = ok == 1; if (ok == 1) c->basis = x; }
  // flex: none, auto, or grow [shrink] [basis].
  else if (TL_IS("flex")) {
    if (TL_V("none")) c->grow = 0, c->fixed = 1, c->set_basis = 0;
    else if (TL_V("auto")) c->grow = 1, c->fixed = 0, c->set_basis = 0;
    else {
      char *z; c->grow = strtod(v, &z); c->fixed = 0; c->set_basis = 1; c->basis = 0;
      const char *q = z; while (q < e && *q == ' ') q++;
      if (q < e) { char *z2; double sh = strtod(q, &z2); if (z2 != q && (z2 >= e || *z2 == ' ')) { c->fixed = sh == 0; q = z2; while (q < e && *q == ' ') q++; } }
      if (q < e) { int o2 = 1; double x = tl_len(q, e, c->size, &o2, 0); if (o2 == 1) c->basis = x; else c->set_basis = 0; }
    }
  }
  else if (TL_IS("gap")) { const char *a; double r = tl_len(v, e, c->size, &ok, &a); if (ok) { int o2 = 1; double cc = tl_len(a, e, c->size, &o2, 0); c->gap_r = r; c->gap_c = o2 == 1 ? cc : r; } }
  else if (TL_IS("row-gap")) c->gap_r = tl_len(v, e, c->size, &ok, 0);
  else if (TL_IS("column-gap")) c->gap_c = tl_len(v, e, c->size, &ok, 0);
  else if (TL_IS("padding")) tl_box4(c->pad, v, e, c->size, 0, 0);
  else if (TL_IS("margin")) tl_box4(c->mar, v, e, c->size, &c->auto_ml, &c->auto_mr);
  else if (TL_IS("padding-top")) c->pad[0] = tl_len(v, e, c->size, &ok, 0);
  else if (TL_IS("padding-bottom")) c->pad[2] = tl_len(v, e, c->size, &ok, 0);
  else if (TL_IS("padding-left")) c->pad[3] = tl_len(v, e, c->size, &ok, 0);
  else if (TL_IS("padding-right")) c->pad[1] = tl_len(v, e, c->size, &ok, 0);
  else if (TL_IS("margin-top")) c->mar[0] = tl_len(v, e, c->size, &ok, 0);
  else if (TL_IS("margin-bottom")) c->mar[2] = tl_len(v, e, c->size, &ok, 0);
  else if (TL_IS("margin-left")) { c->auto_ml = TL_V("auto"); c->mar[3] = c->auto_ml ? 0 : tl_len(v, e, c->size, &ok, 0); }
  else if (TL_IS("margin-right")) { c->auto_mr = TL_V("auto"); c->mar[1] = c->auto_mr ? 0 : tl_len(v, e, c->size, &ok, 0); }
  else if (TL_IS("background") || TL_IS("background-color")) { uint32_t x = tl_colour(v, e); if (x != 1) c->bg = x; }
  else if (TL_IS("color")) { uint32_t x = tl_colour(v, e); if (x != 1) c->color = x; }
  else if (TL_IS("border-radius")) c->radius = tl_len(v, e, c->size, &ok, 0);
  else if (TL_IS("border-top") || TL_IS("border-right") || TL_IS("border-bottom") || TL_IS("border-left")) {
    int i = k[7] == 't' ? 0 : k[7] == 'r' ? 1 : k[7] == 'b' ? 2 : 3;
    if (TL_V("none") || TL_V("0")) c->side[i] = 0;
    else { const char *a; double w = tl_len(v, e, c->size, &ok, &a); if (ok) { c->side[i] = w; a = tl_ws(a, e); while (a < e && *a != ' ') a++; uint32_t x = tl_colour(a, e); c->sidec = x == 1 ? 0xFF000000u : x; } }
  }
  else if (TL_IS("border")) {
    memset(c->side, 0, sizeof c->side);
    if (TL_V("none") || TL_V("0")) c->bw = 0;
    else { const char *a; double w = tl_len(v, e, c->size, &ok, &a); if (ok) { c->bw = w; a = tl_ws(a, e); while (a < e && *a != ' ') a++; uint32_t x = tl_colour(a, e); c->bc = x == 1 ? 0xFF000000u : x; } }
  }
  else if (TL_IS("border-color")) { uint32_t x = tl_colour(v, e); if (x != 1) c->bc = x; }
  // In em and %, of the size it is in (its parent's), not its own.
  else if (TL_IS("font-size")) { double s = tl_len(v, e, c->up_size, &ok, 0); if (ok == 1) c->size = s; }
  else if (TL_IS("font-weight")) c->bold = TL_V("bold") || (v[0] >= '6' && v[0] <= '9');
  else if (TL_IS("font")) {
    // font: [style] [weight] size[/line] family: the weight, size and line
    // height, the weight and line height normal when it doesn't give them.
    // The size has a unit; a bare number before it is the weight (600).
    const char *p = v;
    if (TL_V("inherit")) { c->size = c->up_size; c->line = c->up_line; c->bold = c->up_bold; p = e; }
    else c->bold = 0;
    while ((p = tl_ws(p, e)) < e) {
      const char *w = p; while (w < e && *w != ' ') w++;
      if ((w - p == 4 && !memcmp(p, "bold", 4)) || (w - p == 6 && !memcmp(p, "bolder", 6)) || (w - p == 3 && p[0] >= '6' && p[0] <= '9' && p[1] == '0' && p[2] == '0')) c->bold = 1;
      int o2 = 1; const char *a; double s = tl_len(p, e, c->up_size, &o2, &a);
      int unit = a > p && (a[-1] == 'x' || a[-1] == 'm' || a[-1] == '%' || (a - p == 1 && *p == '0'));
      if (o2 && unit && (a == e || *a == ' ' || *a == '/')) {
        c->size = o2 == 2 ? s / 100 * c->up_size : s;
        c->line = 1.2;
        if (a < e && *a == '/') { char *z; double l = strtod(a + 1, &z); c->line = z < e && *z == 'p' ? l / c->size : z < e && *z == '%' ? l / 100 : l; }
        break;
      }
      p = w;
    }
  }
  else if (TL_IS("line-height")) { char *z; double l = strtod(v, &z); c->line = z < e && *z == 'p' ? l / c->size : l; }
  else if (TL_IS("box-sizing")) c->border_box = TL_V("border-box");
  else if (TL_IS("text-align")) c->align = TL_V("center") ? 1 : TL_V("right") || TL_V("end") ? 2 : 0;
  else if (TL_IS("animation") || TL_IS("animation-name") || TL_IS("animation-duration") || TL_IS("animation-delay")) {
    // animation: name duration [timing] [delay] …: the first time is its
    // duration, the second its delay, and a word that isn't a keyword its
    // name.
    static const char *kw[] = { "ease", "ease-in", "ease-out", "ease-in-out", "linear", "forwards", "backwards", "both", "infinite", "normal", "reverse", "alternate", "alternate-reverse", "running", "paused", "step-start", "step-end" };
    int times = TL_IS("animation-delay") ? 1 : 0, whole = TL_IS("animation");
    if (whole || TL_IS("animation-name")) c->anim[0] = 0;
    if (whole) c->adur = c->adelay = 0;
    for (const char *q = v; (q = tl_ws(q, e)) < e;) {
      const char *z = q; while (z < e && *z != ' ' && *z != ',') z++;
      size_t n = (size_t)(z - q);
      char *u; double t = strtod(q, &u);
      if (u > q && (u == z - 2 && !memcmp(u, "ms", 2))) { if (times++ == 0) c->adur = t; else c->adelay = t; }
      else if (u > q && u == z - 1 && *u == 's') { if (times++ == 0) c->adur = t * 1000; else c->adelay = t * 1000; }
      else if (!TL_IS("animation-duration") && !TL_IS("animation-delay")) {
        int k = 0; for (size_t i = 0; i < sizeof kw / sizeof *kw; i++) if (strlen(kw[i]) == n && !memcmp(kw[i], q, n)) k = 1;
        if (!k && n < 32 && !(n == 4 && !memcmp(q, "none", 4))) { memcpy(c->anim, q, n); c->anim[n] = 0; }
      }
      if (*z == ',') break;
      q = z;
    }
  }
  else if (TL_IS("clip-path")) {
    c->npoly = 0;
    if (TL_V("polygon(")) {
      const char *p = v + 8;
      while (p < e && *p != ')' && c->npoly < 12) {
        double *q = c->poly[c->npoly];
        for (int a = 0; a < 2; a++) {
          while (p < e && (*p == ' ' || *p == ',')) p++;
          char *z; q[2 * a] = strtod(p, &z);
          if (z == p) { c->npoly = 0; return; }
          q[2 * a + 1] = *z == '%'; p = z;
          while (p < e && *p != ' ' && *p != ',' && *p != ')') p++;
        }
        c->npoly++;
        while (p < e && *p == ' ') p++;
      }
    }
  }
  else if (TL_IS("overflow")) c->clip = TL_V("hidden") || TL_V("clip") ? 1 : TL_V("auto") || TL_V("scroll") ? 2 : 0;
  else if (TL_IS("position")) c->pos = TL_V("absolute") || TL_V("fixed") ? 2 : TL_V("relative") ? 1 : 0;
  else if (TL_IS("width")) { double x = tl_len(v, e, c->size, &ok, 0); if (ok == 1) c->w = x, c->set_w = 1, c->wpct = 0; else if (ok == 2) c->wpct = x, c->set_w = 0; }
  else if (TL_IS("height")) { double x = tl_len(v, e, c->size, &ok, 0); if (ok == 1) c->h = x, c->set_h = 1; }
  else if (TL_IS("min-height")) { double x = tl_len(v, e, c->size, &ok, 0); if (ok == 1) c->minh = x, c->set_minh = 1; }
  else if (TL_IS("max-height")) { double x = tl_len(v, e, c->size, &ok, 0); if (ok == 1) c->maxh = x, c->set_maxh = 1; }
  else if (TL_IS("max-width")) { double x = tl_len(v, e, c->size, &ok, 0); if (ok == 1) c->maxw = x, c->set_maxw = 1; }
  else if (TL_IS("left")) { double x = tl_len(v, e, c->size, &ok, 0); if (ok == 1) c->left = x, c->set_left = 1; }
  else if (TL_IS("top")) { double x = tl_len(v, e, c->size, &ok, 0); if (ok == 1) c->top = x, c->set_top = 1; }
  else if (TL_IS("aspect-ratio")) { char *z; double a = strtod(v, &z); const char *q = tl_ws(z, e); if (q < e && *q == '/') { double b = strtod(q + 1, 0); if (b > 0) a /= b; } if (a > 0) c->aspect = a; }
  else if (TL_IS("fill")) { uint32_t x = tl_colour(v, e); if (x != 1) c->fill = x; }
  else if (TL_IS("stroke")) { uint32_t x = tl_colour(v, e); if (x != 1) c->stroke = x; }
  else if (TL_IS("stroke-width")) { double x = tl_len(v, e, c->size, &ok, 0); if (ok == 1) c->sw = x; }
  else if (TL_IS("fill-opacity")) c->fop = strtod(v, 0);
  else if (TL_IS("stroke-opacity")) c->sop = strtod(v, 0);
  else if (TL_IS("pointer-events")) c->pe = TL_V("none") ? 4 : TL_V("stroke") || TL_V("visibleStroke") ? 1 : TL_V("fill") || TL_V("visibleFill") ? 2 : TL_V("all") || TL_V("visible") ? 3 : 0;
  else if (TL_IS("stroke-linejoin")) c->join = TL_V("round") ? 1 : TL_V("bevel") ? 2 : 0;
  else if (TL_IS("stroke-dasharray")) {
    if (TL_V("none")) c->dash[0] = c->dash[1] = 0;
    else { const char *a; double x = tl_len(v, e, c->size, &ok, &a); a = tl_ws(a, e); if (a < e && *a == ',') a++; int o2 = 1; double y = tl_len(a, e, c->size, &o2, 0); if (ok == 1) { c->dash[0] = x; c->dash[1] = o2 == 1 ? y : x; } }
  }
  else if (TL_IS("grid-template-columns")) {
    // Tracks, and repeat(N or auto-fit or auto-fill, tracks) (C319).
    c->ncols = 0; c->rep_auto = 0;
    for (const char *p = v; (p = tl_ws(p, e)) < e && c->ncols < 12;) {
      if (e - p >= 7 && !memcmp(p, "repeat(", 7)) {
        const char *q = tl_ws(p + 7, e), *comma = memchr(q, ',', (size_t)(e - q));
        if (!comma) break;
        int times = 0, au = !memcmp(q, "auto-fit", 8) ? 1 : !memcmp(q, "auto-fill", 9) ? 2 : 0;
        if (!au) times = atoi(q);
        // Its tracks end at the bracket closing repeat's.
        const char *r = comma + 1, *z = r; int depth = 1;
        while (z < e && depth) { if (*z == '(') depth++; else if (*z == ')') depth--; if (depth) z++; }
        tl_track ts[12]; int nt = 0;
        for (const char *w = r; (w = tl_ws(w, z)) < z && nt < 12;) ts[nt++] = tl_track_at(&w, z, c->size);
        if (au && nt) { c->rep_auto = au; c->rep = ts[0]; c->ncols = 0; }
        else for (int k = 0; k < times; k++) for (int i = 0; i < nt && c->ncols < 12; i++) c->cols[c->ncols++] = ts[i];
        p = z < e ? z + 1 : e;
        continue;
      }
      c->cols[c->ncols++] = tl_track_at(&p, e, c->size);
    }
  }
  else if (TL_IS("white-space")) c->nowrap = TL_V("nowrap") || (TL_V("pre") && !TL_V("pre-wrap") && !TL_V("pre-line"));
  else if (TL_IS("word-break")) c->breakall = TL_V("break-all");
  else if (TL_IS("overflow-wrap") || TL_IS("word-wrap")) c->breakall = TL_V("anywhere");
  else if (TL_IS("border-collapse")) c->bspace = TL_V("collapse") ? 0 : c->bspace;
  else if (TL_IS("border-spacing")) { double x = tl_len(v, e, c->size, &ok, 0); if (ok == 1) c->bspace = x; }
#undef TL_IS
#undef TL_V
}
static void tl_decls(tl_css *c, const char *d, const char *de) {
  char *r = tl_resolve(d, de);
  const char *e = r + strlen(r);
  // font-size first, so ems in the rest are against it.
  for (int pass = 0; pass < 2; pass++)
    for (const char *p = r; p < e;) {
      const char *s = memchr(p, ';', (size_t)(e - p)); if (!s) s = e;
      const char *a = tl_ws(p, s), *colon = memchr(a, ':', (size_t)(s - a));
      if (colon) {
        const char *kb = colon; while (kb > a && kb[-1] == ' ') kb--;
        const char *v = tl_ws(colon + 1, s), *z = s; while (z > v && (z[-1] == ' ' || z[-1] == '\n')) z--;
        // font-size and font first, so the ems after them are of the box's own.
        int fs = ((size_t)(kb - a) == 9 && !memcmp(a, "font-size", 9)) || ((size_t)(kb - a) == 4 && !memcmp(a, "font", 4));
        if (fs == (pass == 0) && !(kb - a > 1 && a[0] == '-' && a[1] == '-')) tl_decl(c, a, (size_t)(kb - a), v, z);
      }
      p = s + 1;
    }
  free(r);
}

// The browser's own defaults for the tags pages use.
static int tl_inline(const char *t) { return !strcmp(t, "span") || !strcmp(t, "a") || !strcmp(t, "b") || !strcmp(t, "strong") || !strcmp(t, "em") || !strcmp(t, "i") || !strcmp(t, "code") || !strcmp(t, "small") || !strcmp(t, "label") || !strcmp(t, "button") || !strcmp(t, "input") || !strcmp(t, "lab-part") || !strcmp(t, "select") || !strcmp(t, "img"); }
static void tl_defaults(tl_css *c, const char *t, const tl_css *up) {
  memset(c, 0, sizeof *c);
  c->size = up ? up->size : 16; c->color = up ? up->color : (tl_dark ? 0xFFECECEAu : 0xFF000000u);
  c->bold = up ? up->bold : 0; c->align = up ? up->align : 0; c->line = up ? up->line : 1.2;
  c->up_size = c->size; c->up_line = c->line; c->up_bold = c->bold;
  c->display = tl_inline(t) ? TL_INLINE : TL_BLOCK;
  c->nowrap = up ? up->nowrap : 0;
  c->breakall = up ? up->breakall : 0;
  // A table's parts (C319): th bold and centred, cells 1px in, 2px between.
  if (!strcmp(t, "table")) c->display = TL_TABLE, c->bspace = 2;
  if (!strcmp(t, "thead") || !strcmp(t, "tbody") || !strcmp(t, "tfoot")) c->display = TL_ROWS;
  if (!strcmp(t, "tr")) c->display = TL_ROW;
  if (!strcmp(t, "td") || !strcmp(t, "th")) { c->display = TL_CELL; c->pad[0] = c->pad[1] = c->pad[2] = c->pad[3] = 1; }
  if (!strcmp(t, "th")) c->bold = 1, c->align = 1;
  // SVG's paint is inherited: black fill, no stroke, 1 wide.
  if (up) { c->fill = up->fill; c->stroke = up->stroke; c->sw = up->sw; c->fop = up->fop; c->sop = up->sop; c->dash[0] = up->dash[0]; c->dash[1] = up->dash[1]; c->join = up->join; c->pe = up->pe; }
  else { c->fill = 0xFF000000u; c->sw = 1; c->fop = c->sop = 1; }
  if (!strcmp(t, "style") || !strcmp(t, "script") || !strcmp(t, "head") || !strcmp(t, "title")) c->display = TL_NONE;
  if (t[0] == 'h' && t[1] >= '1' && t[1] <= '6' && !t[2]) { static const double em[] = { 2, 1.5, 1.17, 1, .83, .67 }; c->size *= em[t[1] - '1']; c->bold = 1; c->mar[0] = c->mar[2] = c->size * .67; }
  if (!strcmp(t, "p") || !strcmp(t, "ul") || !strcmp(t, "ol")) c->mar[0] = c->mar[2] = c->size;
  if (!strcmp(t, "ul") || !strcmp(t, "ol")) c->pad[3] = 40;
  if (!strcmp(t, "body")) c->mar[0] = c->mar[1] = c->mar[2] = c->mar[3] = 8;
  if (!strcmp(t, "button")) { c->pad[0] = c->pad[2] = 1; c->pad[1] = c->pad[3] = 6; c->bw = 2; c->bc = 0xFF767676u; c->bg = tl_dark ? 0xFF3B3B3Bu : 0xFFEFEFEFu; c->size = 13.33; c->align = 1; }
  if (!strcmp(t, "input")) { c->pad[0] = c->pad[2] = 1; c->pad[1] = c->pad[3] = 2; c->bw = 2; c->bc = 0xFF767676u; c->set_w = 1; c->w = 150; c->size = 13.33; }
}
static void tl_style_of(tl_n *e, const tl_css *up, int root);
// FNV-1a, for the hashes a style is kept by.
static uint64_t tl_h(uint64_t h, const void *p, size_t n) { const unsigned char *b = p; for (size_t i = 0; i < n; i++) { h ^= b[i]; h *= 1099511628211ull; } return h; }
static uint64_t tl_hs(uint64_t h, const char *s) { return s ? tl_h(h, s, strlen(s) + 1) : tl_h(h, "", 1) * 31; }
// What every style is worked out against: the sheet, the window's size
// (vw, vh) and its light or dark.
static uint64_t tl_salt, tl_salt_sheet;
// e's style: its tag's defaults under up (its parent's), then its paint
// attributes, the sheet's rules that match it and its style attribute.
// Kept from the layout before when nothing it was worked out from changed
// (C300): the salt, up, e's attributes and what selectors see of e and
// each box round it (tag, id, classes, style, :hover, :empty,
// :first-child, :last-child). place is 1 for its parent's first element,
// 2 for the last.
static int tl_all;
static int tl_style_at(tl_n *e, const tl_css *up, int root, uint64_t up_h, uint64_t up_chain, int place, int check) {
  if (!e->tag) return 0;
  // Only where something changed (C300): e itself when it or its parent
  // did (check), its children when e's style or what selectors see of it
  // changed, or they did, or something below them.
  int changed = 0;
  if (check || (e->dirt & TL_DIRTY) || !e->sig) {
    int empty = !(e->s && *e->s);
    for (int j = 0; j < e->nk && empty; j++) if (e->kids[j]->tag || (e->kids[j]->s && *e->kids[j]->s)) empty = 0;
    uint64_t ch = tl_h(up_chain, &place, sizeof place);
    ch = tl_hs(tl_hs(tl_hs(tl_hs(ch, e->tag), e->id), e->cls), e->style);
    ch = tl_h(tl_h(ch, &e->hover, sizeof e->hover), &empty, sizeof empty);
    uint64_t sig = tl_h(tl_h(tl_h(ch, &tl_salt, sizeof tl_salt), &up_h, sizeof up_h), &root, sizeof root);
    for (int j = 0; j < e->na; j++) sig = tl_hs(tl_hs(sig, e->ak[j]), e->av[j]);
    if (ch != e->chain) { e->chain = ch; changed = 1; }
    if (sig != e->sig || !e->sig) {
      uint64_t was = e->cs_h;
      tl_style_of(e, up, root);
      e->cs = e->c;
      e->cs_h = tl_h(14695981039346656037ull, &e->cs, sizeof e->cs);
      e->sig = sig;
      if (e->cs_h != was) changed = 1;
    }
  }
  // An animation starts when its name is new on the box, as in a browser.
  if (strcmp(e->c.anim, e->an)) { strcpy(e->an, e->c.anim); e->a0 = tl_ms(); e->aend = 0; e->ax = e->ay = 0; e->as = e->ao = 1; }
  int kids = changed || tl_all || (e->dirt & TL_KIDS);
  e->lay = changed || tl_all || e->dirt;
  int sub = e->lay;
  if (kids || e->below) {
    int first = -1, last = -1, an = 0;
    for (int j = 0; j < e->nk; j++) if (e->kids[j]->tag) { if (first < 0) first = j; last = j; }
    for (int j = 0; j < e->nk; j++) { sub |= tl_style_at(e->kids[j], &e->cs, 0, e->cs_h, e->chain, (j == first) | (j == last) << 1, kids); an |= e->kids[j]->an_sub; }
    e->an_kids = an;
  }
  e->an_sub = e->an[0] || e->an_kids;
  e->dirt = 0; e->below = 0;
  e->lay_sub = sub;
  return sub;
}
static void tl_style_of(tl_n *e, const tl_css *up, int root) {
  tl_defaults(&e->c, e->tag, up);
  // A shape's paint attributes (fill="…"), under the sheet's rules.
  static const char *paints[] = { "fill", "stroke", "stroke-width", "fill-opacity", "stroke-opacity", "stroke-linejoin", "stroke-dasharray" };
  for (int j = 0; j < e->na; j++) for (int i = 0; i < 7; i++) if (!strcmp(e->ak[j], paints[i])) tl_decl(&e->c, e->ak[j], strlen(e->ak[j]), e->av[j], e->av[j] + strlen(e->av[j]));
  // The sheet's rules that match, by specificity and then order.
  int idx[512], n = 0;
  for (int i = 0; i < tl_nrules && n < 512; i++) if (tl_matches(&tl_rules[i], e, root)) idx[n++] = i;
  for (int i = 1; i < n; i++) for (int j = i; j > 0 && (tl_rules[idx[j]].spec < tl_rules[idx[j - 1]].spec || (tl_rules[idx[j]].spec == tl_rules[idx[j - 1]].spec && tl_rules[idx[j]].order < tl_rules[idx[j - 1]].order)); j--) { int t = idx[j]; idx[j] = idx[j - 1]; idx[j - 1] = t; }
  for (int i = 0; i < n; i++) tl_decls(&e->c, tl_rules[idx[i]].decl, tl_rules[idx[i]].end);
  if (e->style) { tl_vars_of = e; tl_decls(&e->c, e->style, e->style + strlen(e->style)); tl_vars_of = 0; }
  // A border on one side takes room as padding does (inside the box).
  for (int i = 0; i < 4; i++) e->c.pad[i] += e->c.side[i];
}

// ---- Layout. Each box's x, y are against its parent's box.
// Text k's width and lines at width: measured again only when its text,
// font or width changed (a line that fit fits in any wider width).
static void tl_measure(tl_n *k, double width, double *w, int *lines) {
  double size = k->parent ? k->parent->c.size : 16; int bold = k->parent ? k->parent->c.bold : 0;
  // white-space: nowrap, one line however wide (C319).
  if (k->parent && k->parent->c.nowrap) width = 1e9;
  if (k->measured && k->m_size == size && k->m_bold == bold && (k->m_width == width || (k->m_lines == 1 && k->m_w <= width && k->m_w <= k->m_width))) { *w = k->m_w; *lines = k->m_lines; return; }
  tl_ui->measure(tl_ui->ctx, k->s, strlen(k->s), size, bold, width, w, lines);
  k->measured = 1; k->m_size = size; k->m_bold = bold; k->m_width = width; k->m_w = *w; k->m_lines = *lines;
}
static void tl_lay(tl_n *e, double avail);
// A picture's viewBox (x, y, width, height), when it has one.
static int tl_viewbox(tl_n *e, double *vb) {
  // A canvas's units: its width and height (300 by 150 without them).
  if (!strcmp(e->tag, "canvas")) {
    const char *w = tl_attr(e, "width"), *h = tl_attr(e, "height");
    vb[0] = vb[1] = 0; vb[2] = w ? strtod(w, 0) : 300; vb[3] = h ? strtod(h, 0) : 150;
    return vb[2] > 0 && vb[3] > 0;
  }
  const char *p = tl_attr(e, "viewBox");
  if (!p) return 0;
  for (int i = 0; i < 4; i++) { char *z; vb[i] = strtod(p, &z); if (z == p) return 0; p = z; while (*p == ' ' || *p == ',') p++; }
  return vb[2] > 0 && vb[3] > 0;
}
static double tl_line(const tl_css *c) { return c->size * c->line; }
static int tl_blank(tl_n *k) { if (k->tag) return 0; for (const char *p = k->s; *p; p++) if (*p != ' ' && *p != '\n' && *p != '\t') return 0; return 1; }
// The children laid out, with display: contents opened up.
static int tl_items(tl_n *e, tl_n **out, int cap, int n) {
  for (int j = 0; j < e->nk && n < cap; j++) {
    tl_n *k = e->kids[j];
    if (k->tag && k->c.display == TL_CONTENTS) { k->x = k->y = 0; k->w = k->h = 0; k->relaid = 1; n = tl_items(k, out, cap, n); }
    else out[n++] = k;
  }
  return n;
}
// Where k is against e, when k sits in a box opened up inside e: its own
// box's place is against the contents box, which is at 0, 0 of e.
// A set width or height as a border box.
static double tl_border_w(const tl_css *c) { return c->border_box ? c->w : c->w + c->pad[1] + c->pad[3] + 2 * c->bw; }
static double tl_border_h(const tl_css *c) { return c->border_box ? c->h : c->h + c->pad[0] + c->pad[2] + 2 * c->bw; }
static double tl_outer_w(tl_n *k) { return k->w + (k->tag ? k->c.mar[1] + k->c.mar[3] : 0); }
static double tl_outer_h(tl_n *k) { return k->h + (k->tag ? k->c.mar[0] + k->c.mar[2] : 0); }
// The width k takes when nothing presses it: laid out in avail, then as
// narrow as its content.
static int tl_basis_wins;
static double tl_table_fit(tl_n *t);
static double tl_fit(tl_n *k, double avail) {
  if (!k->tag) { double w; int lines; tl_measure(k, avail, &w, &lines); return w; }
  if (k->c.set_w) return tl_border_w(&k->c) + k->c.mar[1] + k->c.mar[3];
  if (k->c.display == TL_TABLE) { double w = tl_table_fit(k) + k->c.mar[1] + k->c.mar[3]; return w < avail ? w : avail; }
  // A picture with no width set is 300 wide, as a browser's.
  if (tl_pic(k)) { double w = 300 + k->c.pad[1] + k->c.pad[3] + 2 * k->c.bw + k->c.mar[1] + k->c.mar[3]; return w < avail ? w : avail; }
  tl_n *it[256]; int n = tl_items(k, it, 256, 0);
  double inner = 0, line = 0, edge = k->c.pad[1] + k->c.pad[3] + 2 * k->c.bw + k->c.mar[1] + k->c.mar[3];
  int flexrow = k->c.display == TL_FLEX && k->c.row, used = 0;
  for (int j = 0; j < n; j++) {
    if (it[j]->tag && (it[j]->c.display == TL_NONE || it[j]->c.pos == 2)) continue;
    if ((k->c.display == TL_FLEX || k->c.display == TL_GRID) && tl_blank(it[j])) continue;
    double w = tl_fit(it[j], avail - edge);
    int block = it[j]->tag && it[j]->c.display != TL_INLINE && k->c.display != TL_FLEX;
    if (flexrow) { line += w + (used++ ? k->c.gap_c : 0); }
    else if (block || (k->c.display == TL_FLEX && !k->c.row)) { if (line > inner) inner = line; line = 0; if (w > inner) inner = w; }
    else line += w;
  }
  if (line > inner) inner = line;
  double w = inner + edge;
  return w < avail ? w : avail;
}
// The narrowest k can be (CSS's min-content width): a text as wide as its
// longest word, a box as its widest child (C319).
static double tl_min(tl_n *k) {
  if (!k->tag) {
    // Each word measured on its own, one line: a platform's measure at a
    // width narrower than a word breaks inside it (DirectWrite does).
    double size = k->parent ? k->parent->c.size : 16; int bold = k->parent ? k->parent->c.bold : 0;
    if (k->parent && k->parent->c.nowrap) { double w; int lines; tl_measure(k, 1e9, &w, &lines); return w; }
    if (k->parent && k->parent->c.breakall) { double w; int lines; tl_ui->measure(tl_ui->ctx, k->s, strlen(k->s), size, bold, 0.01, &w, &lines); return w; }
    if (k->lo_ok && k->lo_size == size && k->lo_bold == bold) return k->lo_w;
    double most = 0;
    for (const char *p = k->s; *p;) {
      while (*p == ' ' || *p == '\n' || *p == '\t') p++;
      const char *q = p; while (*q && *q != ' ' && *q != '\n' && *q != '\t') q++;
      if (q > p) { double w; int lines; tl_ui->measure(tl_ui->ctx, p, (size_t)(q - p), size, bold, 1e9, &w, &lines); if (w > most) most = w; }
      p = q;
    }
    k->lo_ok = 1; k->lo_size = size; k->lo_bold = bold; k->lo_w = most;
    return most;
  }
  if (k->c.display == TL_NONE || k->c.pos == 2) return 0;
  double edge = k->c.pad[1] + k->c.pad[3] + 2 * k->c.bw + k->c.mar[1] + k->c.mar[3];
  if (k->c.set_w) return tl_border_w(&k->c) + k->c.mar[1] + k->c.mar[3];
  if (tl_pic(k)) return edge;
  if (k->c.nowrap) return tl_fit(k, 1e9);
  tl_n *it[256]; int n = tl_items(k, it, 256, 0);
  double most = 0, row = 0;
  int flexrow = k->c.display == TL_FLEX && k->c.row && !k->c.wrap;
  for (int j = 0; j < n; j++) { double m = tl_min(it[j]); if (m > most) most = m; row += m; }
  return (flexrow ? row : most) + edge;
}
// A table's rows (C319): those in its row groups and its own, in order.
static int tl_rows(tl_n *t, tl_n **rows, int cap) {
  tl_n *it[256]; int n = tl_items(t, it, 256, 0), m = 0;
  for (int j = 0; j < n && m < cap; j++) {
    tl_n *k = it[j];
    if (!k->tag || k->c.display == TL_NONE) continue;
    if (k->c.display == TL_ROWS) { tl_n *r[256]; int nr = tl_items(k, r, 256, 0); for (int i = 0; i < nr && m < cap; i++) if (r[i]->tag && r[i]->c.display != TL_NONE) rows[m++] = r[i]; }
    else rows[m++] = k;
  }
  return m;
}
// A row's cells.
static int tl_cells(tl_n *r, tl_n **cells, int cap) {
  tl_n *it[64]; int n = tl_items(r, it, 64, 0), m = 0;
  for (int j = 0; j < n && m < cap; j++) if (it[j]->tag && it[j]->c.display != TL_NONE && it[j]->c.pos != 2) cells[m++] = it[j];
  return m;
}
// Each column's narrowest and widest (min- and max-content) widths; the
// number of columns.
#define TL_MAXCOLS 32
static int tl_columns(tl_n *t, double *lo, double *hi) {
  tl_n *rows[4096]; int nr = tl_rows(t, rows, 4096), nc = 0;
  for (int i = 0; i < TL_MAXCOLS; i++) lo[i] = hi[i] = 0;
  for (int r = 0; r < nr; r++) {
    tl_n *cells[TL_MAXCOLS]; int n = tl_cells(rows[r], cells, TL_MAXCOLS);
    if (n > nc) nc = n;
    for (int i = 0; i < n; i++) {
      double a = tl_min(cells[i]), b = tl_fit(cells[i], 1e9);
      if (cells[i]->c.set_w) a = b = tl_border_w(&cells[i]->c);
      if (b < a) b = a;
      if (a > lo[i]) lo[i] = a;
      if (b > hi[i]) hi[i] = b;
    }
  }
  return nc;
}
// A table's width when nothing presses it: its columns at their widest.
static double tl_table_fit(tl_n *t) {
  double lo[TL_MAXCOLS], hi[TL_MAXCOLS]; int nc = tl_columns(t, lo, hi);
  double w = t->c.bspace * (nc + 1) + t->c.pad[1] + t->c.pad[3] + 2 * t->c.bw;
  for (int i = 0; i < nc; i++) w += hi[i];
  return w;
}
static void tl_text_lay(tl_n *k, double avail) {
  double w; int lines = 1;
  tl_n *p = k->parent;
  tl_measure(k, avail, &w, &lines);
  if (lines < 1) lines = 1;
  k->w = w; k->h = lines * (p ? tl_line(&p->c) : 19.2);
}
// e's children in its content box, which is w wide; its content height.
static double tl_flow(tl_n *e, double w) {
  tl_n *it[256]; int n = tl_items(e, it, 256, 0);
  const tl_css *c = &e->c;
  double ox = c->pad[3] + c->bw, oy = c->pad[0] + c->bw;
  double y = 0;
  // Its content box's height when it has one set (C320a): a row of one
  // line, and a grid's rows, fill it.
  double inner_h = c->set_h ? tl_border_h(c) - c->pad[0] - c->pad[2] - 2 * c->bw : -1;
  if (c->display == TL_FLEX && c->row) {
    // A row of items, in lines when it wraps: each as wide as its basis
    // (or its content), then grown into the line's room by flex-grow, or
    // shrunk to it; then placed across the line by align-items.
    int j0 = 0, any = 0;
    while (j0 < n) {
      int ln[256], m = 0, j = j0; double used = 0, grow = 0;
      for (; j < n; j++) {
        tl_n *k = it[j];
        if (tl_blank(k)) { k->w = k->h = 0; continue; }
        if (k->tag && (k->c.display == TL_NONE || k->c.pos == 2)) continue;
        double mar = k->tag ? k->c.mar[1] + k->c.mar[3] : 0;
        double edge = k->tag ? k->c.pad[1] + k->c.pad[3] + 2 * k->c.bw : 0;
        // A flex-basis sets the width, over a width set (C319).
        if (k->tag && k->c.set_basis) tl_basis_wins = 1;
        tl_lay(k, k->tag && k->c.set_basis ? (k->c.border_box ? k->c.basis : k->c.basis + edge) : tl_fit(k, w) - mar);
        double kw = tl_outer_w(k);
        if (m && c->wrap && used + c->gap_c + kw > w + 0.01) break;
        used += (m ? c->gap_c : 0) + kw; ln[m++] = j;
        if (k->tag) grow += k->c.grow;
      }
      // Shrunk by their widths (flex-shrink 1), the fixed ones and texts
      // aside.
      double room = w - used, shrink = 0;
      for (int i = 0; i < m; i++) { tl_n *k = it[ln[i]]; if (k->tag && (!k->c.set_w || k->c.set_basis) && !k->c.fixed) shrink += k->w; }
      for (int i = 0; i < m; i++) {
        tl_n *k = it[ln[i]];
        if (!k->tag || (k->c.set_w && !k->c.set_basis)) continue;
        if (room > 0.01 && grow > 0 && k->c.grow > 0) { tl_basis_wins = k->c.set_basis; tl_lay(k, k->w + room * k->c.grow / grow); }
        else if (room < -0.01 && shrink > 0 && !k->c.fixed) { double x = k->w + room * k->w / shrink; tl_basis_wins = k->c.set_basis; tl_lay(k, x > 0 ? x : 0); }
      }
      double x = 0, lineh = 0;
      for (int i = 0; i < m; i++) if (tl_outer_h(it[ln[i]]) > lineh) lineh = tl_outer_h(it[ln[i]]);
      if (!c->wrap && inner_h >= 0) lineh = inner_h;
      for (int i = 0; i < m; i++) {
        tl_n *k = it[ln[i]];
        double oh = tl_outer_h(k), dy = c->items == 2 ? (lineh - oh) / 2 : c->items == 3 ? lineh - oh : 0;
        // Stretched to the line's height (not a picture, which keeps its own).
        if (!c->items && k->tag && !k->c.set_h && !k->c.set_maxh && !tl_pic(k)) k->h = lineh - k->c.mar[0] - k->c.mar[2];
        if (i) x += c->gap_c;
        k->x = ox + x + (k->tag ? k->c.mar[3] : 0); k->y = oy + y + dy + (k->tag ? k->c.mar[0] : 0);
        x += tl_outer_w(k);
      }
      if (m) { if (any) y += c->gap_r; y += lineh; any = 1; }
      j0 = j;
    }
    return y;
  }
  if (c->display == TL_FLEX) {
    int first = 1;
    for (int j = 0; j < n; j++) {
      tl_n *k = it[j];
      if (tl_blank(k)) { k->w = k->h = 0; continue; }
      if (k->tag && (k->c.display == TL_NONE || k->c.pos == 2)) continue;
      // Across a column: as wide as it (stretch), or as its content.
      double mar = k->tag ? k->c.mar[1] + k->c.mar[3] : 0, fw = c->items ? tl_fit(k, w) - mar : w;
      tl_lay(k, fw);
      double dx = c->items == 2 ? (w - tl_outer_w(k)) / 2 : c->items == 3 ? w - tl_outer_w(k) : 0;
      if (!first) y += c->gap_r;
      k->x = ox + dx + (k->tag ? k->c.mar[3] : 0); k->y = oy + y + (k->tag ? k->c.mar[0] : 0);
      y += tl_outer_h(k); first = 0;
    }
    return y;
  }
  if (c->display == TL_GRID && (c->ncols > 0 || c->rep_auto)) {
    int m = 0;
    tl_n *cells[256];
    for (int j = 0; j < n; j++) if (tl_blank(it[j])) it[j]->w = it[j]->h = 0; else if (!(it[j]->tag && (it[j]->c.display == TL_NONE || it[j]->c.pos == 2))) cells[m++] = it[j];
    // repeat(auto-fit, minmax(a, 1fr)): as many columns as fit at their
    // least (C319); auto-fit no more than there are items.
    tl_track cols[12]; int nc = c->ncols;
    memcpy(cols, c->cols, sizeof cols);
    if (c->rep_auto) {
      tl_track t = c->rep;
      double least = t.kind == 0 ? t.a : t.kind == 1 ? t.b : t.kind == 3 ? t.a : 0;
      nc = least > 0 ? (int)((w + c->gap_c) / (least + c->gap_c)) : 1;
      if (nc < 1) nc = 1;
      if (nc > 12) nc = 12;
      if (c->rep_auto == 1 && m > 0 && nc > m) nc = m;
      for (int i = 0; i < nc; i++) cols[i] = t;
    }
    double cw[12] = { 0 }, fixed = 0, fr = 0;
    for (int i = 0; i < nc; i++) {
      tl_track t = cols[i];
      if (t.kind == 0) cw[i] = t.a;
      else if (t.kind == 2) for (int j = i; j < m; j += nc) { double f = tl_fit(cells[j], w); if (f > cw[i]) cw[i] = f; }
      if (t.kind == 1) fr += t.a; else if (t.kind != 3) fixed += cw[i];
    }
    double gaps = c->gap_c * (nc - 1), left = w - fixed - gaps;
    for (int i = 0; i < nc; i++) if (cols[i].kind == 3) { double x = left < cols[i].b ? left : cols[i].b; if (x < cols[i].a) x = cols[i].a; cw[i] = x; left -= x; }
    // Fractions share what is left, each at least its least (minmax(b, a fr)).
    for (int i = 0; i < nc; i++) if (cols[i].kind == 1) cw[i] = fr > 0 && left > 0 ? left * cols[i].a / fr : 0;
    for (int pass = 0; pass < nc; pass++) {
      double held = 0, hfr = 0; int any = 0;
      for (int i = 0; i < nc; i++) if (cols[i].kind == 1) { if (cw[i] < cols[i].b - 0.001) any = 1; if (cw[i] <= cols[i].b + 0.001) held += cols[i].b; else hfr += cols[i].a; }
      if (!any) break;
      double rest = left - held;
      for (int i = 0; i < nc; i++) if (cols[i].kind == 1) cw[i] = cw[i] <= cols[i].b + 0.001 ? cols[i].b : hfr > 0 && rest > 0 ? rest * cols[i].a / hfr : 0;
    }
    // Each row as high as its highest item; in a grid of a set height,
    // the room left shared among the rows (align-content's stretch, C320a).
    int nrow = (m + nc - 1) / nc; double rhs[256], total = 0;
    for (int r = 0; r < nrow && r < 256; r++) {
      double rh = 0;
      for (int i = 0; i < nc && r * nc + i < m; i++) { tl_n *k = cells[r * nc + i]; tl_lay(k, k->tag ? cw[i] - k->c.mar[1] - k->c.mar[3] : cw[i]); if (tl_outer_h(k) > rh) rh = tl_outer_h(k); }
      rhs[r] = rh; total += rh + (r ? c->gap_r : 0);
    }
    if (inner_h > total && nrow > 0 && nrow <= 256) for (int r = 0; r < nrow; r++) rhs[r] += (inner_h - total) / nrow;
    for (int r = 0; r * nc < m && r < 256; r++) {
      double rh = rhs[r], x = 0;
      for (int i = 0; i < nc && r * nc + i < m; i++) {
        tl_n *k = cells[r * nc + i];
        // align-items: stretch (a grid's normal), start, center or end (C319).
        double oh = tl_outer_h(k), dy = c->items == 2 ? (rh - oh) / 2 : c->items == 3 ? rh - oh : 0;
        if (!c->items && k->tag && !k->c.set_h && !k->c.set_maxh && !tl_pic(k) && k->c.aspect <= 0) k->h = rh - k->c.mar[0] - k->c.mar[2];
        k->x = ox + x + (k->tag ? k->c.mar[3] : 0); k->y = oy + y + dy + (k->tag ? k->c.mar[0] : 0);
        x += cw[i] + c->gap_c;
      }
      y += rh + (r * nc + nc < m ? c->gap_r : 0);
    }
    return y;
  }
  if (c->display == TL_TABLE) {
    // A table (C319): each column as wide as its widest cell when they
    // fit, the room left shared by how wide they are; when they don't,
    // each at least its narrowest, the rest shared by how much more each
    // wants. Rows one under another, as high as their highest cell, each
    // cell as high as its row; groups of rows round theirs.
    double lo[TL_MAXCOLS], hi[TL_MAXCOLS], cw[TL_MAXCOLS];
    int nc = tl_columns(e, lo, hi);
    double sp = c->bspace, room = w - sp * (nc + 1), slo = 0, shi = 0;
    for (int i = 0; i < nc; i++) slo += lo[i], shi += hi[i];
    for (int i = 0; i < nc; i++) {
      if (shi <= room) cw[i] = shi > 0 ? hi[i] + (room - shi) * hi[i] / shi : room / nc;
      else if (slo >= room) cw[i] = lo[i];
      else cw[i] = lo[i] + (hi[i] - lo[i]) * (room - slo) / (shi - slo);
    }
    double tw = sp * (nc + 1); for (int i = 0; i < nc; i++) tw += cw[i];
    y = sp;
    tl_n *in[256]; int ni = tl_items(e, in, 256, 0);
    for (int j = 0; j < ni; j++) {
      tl_n *g = in[j];
      if (!g->tag || g->c.display == TL_NONE) { if (!g->tag) g->w = g->h = 0; continue; }
      int group = g->c.display == TL_ROWS;
      tl_n *rows[4096]; int nr = 0;
      if (group) { tl_n *r[256]; int k = tl_items(g, r, 256, 0); for (int i = 0; i < k && nr < 4096; i++) if (r[i]->tag && r[i]->c.display != TL_NONE) rows[nr++] = r[i]; else if (!r[i]->tag) r[i]->w = r[i]->h = 0; }
      else rows[nr++] = g;
      double gy = y;
      for (int r = 0; r < nr; r++) {
        tl_n *row = rows[r], *cells[TL_MAXCOLS];
        int n2 = tl_cells(row, cells, TL_MAXCOLS);
        double rh = 0, x = sp;
        for (int i = 0; i < n2; i++) { tl_lay(cells[i], cw[i]); if (cells[i]->h > rh) rh = cells[i]->h; }
        for (int i = 0; i < n2; i++) { cells[i]->h = rh; cells[i]->x = x; cells[i]->y = 0; x += cw[i] + sp; }
        tl_n *t2[64]; int nt = tl_items(row, t2, 64, 0);
        for (int i = 0; i < nt; i++) if (!t2[i]->tag) t2[i]->w = t2[i]->h = 0;
        row->x = group ? 0 : ox; row->y = group ? y - gy : oy + y; row->w = tw; row->h = rh; row->relaid = 1;
        y += rh + sp;
      }
      if (group) { g->x = ox; g->y = oy + gy; g->w = tw; g->h = nr ? y - sp - gy : 0; g->relaid = 1; }
    }
    return y;
  }
  // Block and inline flow: blocks one under another; texts and inline
  // boxes along lines, a new line when one is full.
  double x = 0, lineh = 0, below = 0;
  int inl = 0;
  for (int j = 0; j < n; j++) {
    tl_n *k = it[j];
    if (k->tag && (k->c.display == TL_NONE || k->c.pos == 2)) continue;
    int block = k->tag && k->c.display != TL_INLINE;
    if (block) {
      if (inl) { y += lineh; x = 0; lineh = 0; inl = 0; }
      tl_lay(k, w - k->c.mar[1] - k->c.mar[3]);
      // An empty block (nothing in it, no padding or border) lets the
      // margins round it collapse through it, its own too.
      if (k->h == 0 && !k->c.set_h && !k->c.pad[0] && !k->c.pad[2] && !k->c.bw && !k->c.side[0] && !k->c.side[2]) {
        double m = below; if (k->c.mar[0] > m) m = k->c.mar[0]; if (k->c.mar[2] > m) m = k->c.mar[2];
        k->x = ox + k->c.mar[3]; k->y = oy + y - below;
        y += m - below; below = m;
        continue;
      }
      // Margins of blocks one under another collapse to the larger.
      double top = k->c.mar[0] > below ? k->c.mar[0] - below : 0;
      double mx = k->c.mar[3];
      if (k->c.auto_ml && k->c.auto_mr) mx = (w - k->w) / 2;
      else if (k->c.auto_ml) mx = w - k->w - k->c.mar[1];
      k->x = ox + mx; k->y = oy + y + top;
      y += top + k->h + k->c.mar[2]; below = k->c.mar[2];
    } else {
      if (tl_blank(k) && !inl) { k->w = k->h = 0; continue; }
      double kw;
      if (!k->tag) { tl_text_lay(k, w - x > 0 ? w - x : w); kw = k->w; if (x > 0 && x + kw > w + 0.01) { y += lineh; x = 0; lineh = 0; tl_text_lay(k, w); kw = k->w; } }
      else { double fw = tl_fit(k, w); tl_lay(k, fw - k->c.mar[1] - k->c.mar[3]); kw = tl_outer_w(k); if (x > 0 && x + kw > w + 0.01) { y += lineh; x = 0; lineh = 0; } }
      k->x = ox + x + (k->tag ? k->c.mar[3] : 0); k->y = oy + y + (k->tag ? k->c.mar[0] : 0);
      x += kw; if (tl_outer_h(k) > lineh) lineh = tl_outer_h(k);
      inl = 1; below = 0;
    }
  }
  if (inl) y += lineh;
  // Text alignment of a line of one: centred or right.
  if (c->align && n) for (int j = 0; j < n; j++) if (!it[j]->tag || it[j]->c.display == TL_INLINE) { double lw = it[j]->w; if (c->align == 1) it[j]->x = ox + (w - lw) / 2; else it[j]->x = ox + w - lw; }
  return y;
}
// A block's first child's top margin, and its last child's bottom one,
// collapse through it where nothing (padding, a border, a set height)
// stands between them, as CSS's margin collapsing does: a page's h1 in a
// main with no padding starts at main's top, its margin outside main.
static void tl_collapse_at(tl_n *e);
// force: e's parent's style changed, which e's collapsing reads. A box
// nothing changed in keeps what its children gave it (C300c).
static void tl_collapse(tl_n *e, int force) {
  if (!e->tag) return;
  if (TL_KEEP && !force && !e->lay_sub && e->c_done) { e->c.mar[0] = e->cm[0]; e->c.mar[2] = e->cm[1]; return; }
  tl_collapse_at(e);
  e->cm[0] = e->c.mar[0]; e->cm[1] = e->c.mar[2]; e->c_done = 1;
}
static void tl_collapse_at(tl_n *e) {
  // Its margins as its style gives them, before they collapse again
  // (its style is kept between layouts, C300).
  e->c.mar[0] = e->cs.mar[0]; e->c.mar[2] = e->cs.mar[2];
  for (int j = 0; j < e->nk; j++) tl_collapse(e->kids[j], e->lay);
  // A flex or grid item holds its children's margins (a formatting context of its own).
  if (e->c.display != TL_BLOCK || e->c.pos == 2 || (e->parent && e->parent->tag && (e->parent->c.display == TL_FLEX || e->parent->c.display == TL_GRID))) return;
  for (int end = 0; end < 2; end++) {
    int side = end ? 2 : 0;
    if (e->c.pad[side] || e->c.bw || (end && e->c.set_h)) continue;
    tl_n *k = 0;
    for (int j = 0; j < e->nk; j++) {
      tl_n *x = e->kids[end ? e->nk - 1 - j : j];
      if (x->tag && (x->c.display == TL_NONE || x->c.pos == 2)) continue;
      if (!x->tag && tl_blank(x)) continue;
      k = x; break;
    }
    if (!k || !k->tag || k->c.display != TL_BLOCK || k->c.auto_ml) continue;
    if (k->c.mar[side] > e->c.mar[side]) e->c.mar[side] = k->c.mar[side];
    k->c.mar[side] = 0;
  }
}
// e laid out avail wide (its border box, margins outside).
static void tl_lay_at(tl_n *e, double avail, int basis);
// A box nothing in changed, laid out as wide as before, is as it was
// (C300c): its size, and its children where they were. tl_basis_wins:
// e is a flex item whose flex-basis is its width, whatever width it has
// set (C319), for this call only.
static void tl_lay(tl_n *e, double avail) {
  int basis = tl_basis_wins; tl_basis_wins = 0;
  if (!e->tag) { tl_text_lay(e, avail); return; }
  if (TL_KEEP && e->l_done && !e->lay_sub && !(e->parent && e->parent->lay) && avail == e->l_avail && basis == e->l_basis) { e->w = e->l_w; e->h = e->l_h; e->inside = e->l_inside; return; }
  tl_lay_at(e, avail, basis); e->relaid = 1; e->l_basis = basis;
  e->l_done = 1; e->l_avail = avail; e->l_w = e->w; e->l_h = e->h; e->l_inside = e->inside;
}
static void tl_lay_at(tl_n *e, double avail, int basis) {
  tl_css *c = &e->c;
  double edge = c->pad[1] + c->pad[3] + 2 * c->bw;
  // A width in % of the box it is in (avail, its margins aside): its
  // content box's, or its border box's with border-box sizing. A table
  // with none is as wide as its columns want, up to avail (C319).
  double w = c->set_w && !basis ? tl_border_w(c) : c->wpct > 0 ? avail * c->wpct / 100 + (c->border_box ? 0 : edge) : avail;
  if (c->display == TL_TABLE && !c->set_w && c->wpct <= 0) { double f = tl_table_fit(e); if (f < w) w = f; }
  double mw = c->border_box ? c->maxw : c->maxw + edge;
  if (c->set_maxw && w > mw) w = mw;
  if (w < 0) w = 0;
  double vb[4];
  int pic = tl_pic(e);
  // A picture's shapes aren't boxes; with no height set it is as high as
  // its viewBox is for its width (150 without one).
  double h = (pic ? (tl_viewbox(e, vb) ? (w - edge) * vb[3] / vb[2] : 150) : tl_flow(e, w - edge));
  // A field to type in is a line high inside, empty or not (C319).
  if (!pic && (!strcmp(e->tag, "input") || !strcmp(e->tag, "select")) && h < tl_line(c)) h = tl_line(c);
  h += c->pad[0] + c->pad[2] + 2 * c->bw;
  if (!c->set_h && c->aspect > 0) h = c->border_box ? w / c->aspect : (w - edge) / c->aspect + c->pad[0] + c->pad[2] + 2 * c->bw;
  e->inside = h;
  if (c->set_h) h = tl_border_h(c);
  else {
    // max-height, then min-height, which wins over it (as CSS's).
    double edge_h = c->pad[0] + c->pad[2] + 2 * c->bw;
    if (c->set_maxh) { double mh = c->border_box ? c->maxh : c->maxh + edge_h; if (h > mh) h = mh; }
    if (c->set_minh) { double mh = c->border_box ? c->minh : c->minh + edge_h; if (h < mh) h = mh; }
  }
  e->w = w; e->h = h;
  // Absolutely placed children: at left and top of e's padding box.
  for (int j = 0; j < e->nk; j++) {
    tl_n *k = e->kids[j];
    if (!k->tag || k->c.pos != 2 || k->c.display == TL_NONE) continue;
    tl_lay(k, k->c.set_w ? tl_border_w(&k->c) : tl_fit(k, w) - k->c.mar[1] - k->c.mar[3]);
    k->x = c->bw + (k->c.set_left ? k->c.left : c->pad[3]) + k->c.mar[3];
    k->y = c->bw + (k->c.set_top ? k->c.top : c->pad[0]) + k->c.mar[0];
  }
}
static void tl_place(tl_n *e, double x, double y, double w, double h, int shown) {
  double v[5] = { x, y, w, h, shown };
  if ((e->sent & 1) && !memcmp(v, e->sent_place, sizeof v)) return;
  memcpy(e->sent_place, v, sizeof v); e->sent |= 1;
  tl_ui->place(tl_ui->ctx, e->view, x, y, w, h, shown);
}
static void tl_paint(tl_n *e, uint32_t bg, double radius, double bw, uint32_t bc) {
  double v[4] = { bg, radius, bw, bc };
  if ((e->sent & 2) && !memcmp(v, e->sent_paint, sizeof v)) return;
  memcpy(e->sent_paint, v, sizeof v); e->sent |= 2;
  tl_ui->paint(tl_ui->ctx, e->view, bg, radius, bw, bc);
}
static void tl_font(tl_n *e, const tl_css *c) {
  double v[5] = { c->size, c->bold, c->color, c->align, c->size * c->line };
  if ((e->sent & 4) && !memcmp(v, e->sent_font, sizeof v)) return;
  memcpy(e->sent_font, v, sizeof v); e->sent |= 4;
  tl_ui->font(tl_ui->ctx, e->view, c->size, c->bold, c->color, c->align, c->size * c->line);
}
// ---- Pictures (C199f): an svg's shapes as ters_ui's draw ops, in its
// box's units, its viewBox fitted in its content box and centred (SVG's
// xMidYMid meet). Paths (M L H V C S Q T A Z, and their relative forms),
// circles, ellipses, rects, lines, polylines and polygons; groups pass
// their paint on. Text in a picture isn't drawn yet.
typedef struct { double *o; size_t n, cap; double s, tx, ty; } tl_ops;
static void tl_op(tl_ops *d, double x) { if (d->n == d->cap) { d->cap = d->cap ? 2 * d->cap : 256; d->o = realloc(d->o, sizeof *d->o * d->cap); } d->o[d->n++] = x; }
static void tl_pt(tl_ops *d, double x, double y) { tl_op(d, d->tx + x * d->s); tl_op(d, d->ty + y * d->s); }
static void tl_mv(tl_ops *d, double x, double y) { tl_op(d, 1); tl_pt(d, x, y); }
static void tl_ln(tl_ops *d, double x, double y) { tl_op(d, 2); tl_pt(d, x, y); }
static void tl_cu(tl_ops *d, double a, double b, double c, double e, double x, double y) { tl_op(d, 3); tl_pt(d, a, b); tl_pt(d, c, e); tl_pt(d, x, y); }
// An arc from (x0, y0) to (x, y) as curves (SVG 1.1 F.6.5, then a curve
// for each quarter turn or less).
static void tl_arc(tl_ops *d, double x0, double y0, double rx, double ry, double rot, int large, int sweep, double x, double y) {
  if (rx < 0) rx = -rx;
  if (ry < 0) ry = -ry;
  if ((x0 == x && y0 == y)) return;
  if (rx == 0 || ry == 0) { tl_ln(d, x, y); return; }
  double ph = rot * 3.14159265358979323846 / 180, cp = cos(ph), sp = sin(ph);
  double dx = (x0 - x) / 2, dy = (y0 - y) / 2, x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
  double l = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry);
  if (l > 1) { rx *= sqrt(l); ry *= sqrt(l); }
  double num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1, den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  double k = den > 0 && num > 0 ? sqrt(num / den) : 0;
  if (large == sweep) k = -k;
  double cx1 = k * rx * y1 / ry, cy1 = -k * ry * x1 / rx;
  double cx = cp * cx1 - sp * cy1 + (x0 + x) / 2, cy = sp * cx1 + cp * cy1 + (y0 + y) / 2;
  double t1 = atan2((y1 - cy1) / ry, (x1 - cx1) / rx), t2 = atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx), dt = t2 - t1;
  const double tau = 2 * 3.14159265358979323846;
  if (sweep && dt < 0) dt += tau;
  if (!sweep && dt > 0) dt -= tau;
  int segs = (int)ceil(fabs(dt) / (tau / 4) - 1e-9); if (segs < 1) segs = 1;
  double st = dt / segs, a = 4.0 / 3 * tan(st / 4);
  for (int i = 0; i < segs; i++) {
    double u = t1 + st * i, v = u + st;
    double ex1 = cos(u) - a * sin(u), ey1 = sin(u) + a * cos(u), ex2 = cos(v) + a * sin(v), ey2 = sin(v) - a * cos(v), ex = cos(v), ey = sin(v);
#define TL_AX(px, py) (cx + rx * (px) * cp - ry * (py) * sp)
#define TL_AY(px, py) (cy + rx * (px) * sp + ry * (py) * cp)
    tl_cu(d, TL_AX(ex1, ey1), TL_AY(ex1, ey1), TL_AX(ex2, ey2), TL_AY(ex2, ey2), i == segs - 1 ? x : TL_AX(ex, ey), i == segs - 1 ? y : TL_AY(ex, ey));
#undef TL_AX
#undef TL_AY
  }
}
static void tl_ellipse(tl_ops *d, double cx, double cy, double rx, double ry) {
  const double k = 0.5522847498307936;
  tl_mv(d, cx + rx, cy);
  tl_cu(d, cx + rx, cy + k * ry, cx + k * rx, cy + ry, cx, cy + ry);
  tl_cu(d, cx - k * rx, cy + ry, cx - rx, cy + k * ry, cx - rx, cy);
  tl_cu(d, cx - rx, cy - k * ry, cx - k * rx, cy - ry, cx, cy - ry);
  tl_cu(d, cx + k * rx, cy - ry, cx + rx, cy - k * ry, cx + rx, cy);
  tl_op(d, 4);
}
// The next number of a path or a list of points; 0 when there's none.
static int tl_num(const char **p, double *x) {
  const char *q = *p;
  while (*q == ' ' || *q == ',' || *q == '\n' || *q == '\t' || *q == '\r') q++;
  char *z; *x = strtod(q, &z);
  if (z == q) return 0;
  *p = z; return 1;
}
// An arc's flag: one character, 0 or 1, which may touch what follows.
static int tl_flag(const char **p, int *f) {
  const char *q = *p;
  while (*q == ' ' || *q == ',' || *q == '\n' || *q == '\t' || *q == '\r') q++;
  if (*q != '0' && *q != '1') return 0;
  *f = *q == '1'; *p = q + 1; return 1;
}
static void tl_path(tl_ops *d, const char *p) {
  double x = 0, y = 0, sx = 0, sy = 0, qx = 0, qy = 0; // the pen, the subpath's start, the last control point
  char cmd = 0, last = 0;
  for (;;) {
    while (*p == ' ' || *p == ',' || *p == '\n' || *p == '\t' || *p == '\r') p++;
    if (!*p) break;
    if ((*p >= 'A' && *p <= 'Z') || (*p >= 'a' && *p <= 'z')) cmd = *p++;
    else if (!cmd) break;
    int rel = cmd >= 'a', C = rel ? cmd - 32 : cmd;
    double ox = rel ? x : 0, oy = rel ? y : 0, a[7];
    if (C == 'Z') { tl_op(d, 4); x = sx; y = sy; last = 'Z'; cmd = 0; continue; }
    int need = C == 'M' || C == 'L' || C == 'T' ? 2 : C == 'H' || C == 'V' ? 1 : C == 'C' ? 6 : C == 'S' || C == 'Q' ? 4 : C == 'A' ? 7 : -1;
    if (need < 0) break;
    int ok = 1;
    for (int i = 0; i < need && ok; i++) {
      if (C == 'A' && (i == 3 || i == 4)) { int f; ok = tl_flag(&p, &f); a[i] = f; }
      else ok = tl_num(&p, &a[i]);
    }
    if (!ok) break;
    int curve = 0;
    switch (C) {
      case 'M': x = ox + a[0]; y = oy + a[1]; sx = x; sy = y; tl_mv(d, x, y); cmd = rel ? 'l' : 'L'; break;
      case 'L': x = ox + a[0]; y = oy + a[1]; tl_ln(d, x, y); break;
      case 'H': x = ox + a[0]; tl_ln(d, x, y); break;
      case 'V': y = oy + a[0]; tl_ln(d, x, y); break;
      case 'C': tl_cu(d, ox + a[0], oy + a[1], ox + a[2], oy + a[3], ox + a[4], oy + a[5]); qx = ox + a[2]; qy = oy + a[3]; x = ox + a[4]; y = oy + a[5]; curve = 'C'; break;
      case 'S': { double c1x = last == 'C' ? 2 * x - qx : x, c1y = last == 'C' ? 2 * y - qy : y; tl_cu(d, c1x, c1y, ox + a[0], oy + a[1], ox + a[2], oy + a[3]); qx = ox + a[0]; qy = oy + a[1]; x = ox + a[2]; y = oy + a[3]; curve = 'C'; break; }
      case 'Q': case 'T': {
        double c1x, c1y, ex, ey;
        if (C == 'Q') { c1x = ox + a[0]; c1y = oy + a[1]; ex = ox + a[2]; ey = oy + a[3]; }
        else { c1x = last == 'Q' ? 2 * x - qx : x; c1y = last == 'Q' ? 2 * y - qy : y; ex = ox + a[0]; ey = oy + a[1]; }
        tl_cu(d, x + 2.0 / 3 * (c1x - x), y + 2.0 / 3 * (c1y - y), ex + 2.0 / 3 * (c1x - ex), ey + 2.0 / 3 * (c1y - ey), ex, ey);
        qx = c1x; qy = c1y; x = ex; y = ey; curve = 'Q'; break;
      }
      case 'A': tl_arc(d, x, y, a[0], a[1], a[2], (int)a[3], (int)a[4], ox + a[5], oy + a[6]); x = ox + a[5]; y = oy + a[6]; break;
    }
    last = (char)curve;
  }
}
static double tl_at(tl_n *e, const char *k) { const char *v = tl_attr(e, k); return v ? strtod(v, 0) : 0; }
static void tl_points(tl_ops *d, const char *p, int close) {
  double x, y; int first = 1;
  while (p && tl_num(&p, &x) && tl_num(&p, &y)) { if (first) tl_mv(d, x, y); else tl_ln(d, x, y); first = 0; }
  if (close && !first) tl_op(d, 4);
}
static uint32_t tl_alpha(uint32_t c, double o) { if (o >= 1) return c; if (o <= 0) return 0; return (uint32_t)((c >> 24) * o + 0.5) << 24 | (c & 0xFFFFFFu); }
static void tl_shapes(tl_n *e, tl_ops *d) {
  if (!e->tag || e->c.display == TL_NONE) return;
  const char *t = e->tag;
  size_t at = d->n;
  if (!strcmp(t, "g") || !strcmp(t, "svg") || !strcmp(t, "a")) { for (int j = 0; j < e->nk; j++) tl_shapes(e->kids[j], d); return; }
  if (!strcmp(t, "path")) { const char *p = tl_attr(e, "d"); if (p) tl_path(d, p); }
  else if (!strcmp(t, "circle")) { double r = tl_at(e, "r"); if (r > 0) tl_ellipse(d, tl_at(e, "cx"), tl_at(e, "cy"), r, r); }
  else if (!strcmp(t, "ellipse")) { double rx = tl_at(e, "rx"), ry = tl_at(e, "ry"); if (rx > 0 && ry > 0) tl_ellipse(d, tl_at(e, "cx"), tl_at(e, "cy"), rx, ry); }
  else if (!strcmp(t, "rect")) { double x = tl_at(e, "x"), y = tl_at(e, "y"), w = tl_at(e, "width"), h = tl_at(e, "height"); if (w > 0 && h > 0) { tl_mv(d, x, y); tl_ln(d, x + w, y); tl_ln(d, x + w, y + h); tl_ln(d, x, y + h); tl_op(d, 4); } }
  else if (!strcmp(t, "line")) { tl_mv(d, tl_at(e, "x1"), tl_at(e, "y1")); tl_ln(d, tl_at(e, "x2"), tl_at(e, "y2")); }
  else if (!strcmp(t, "polyline") || !strcmp(t, "polygon")) tl_points(d, tl_attr(e, "points"), t[4] == 'g');
  else if (!strcmp(t, "text")) {
    // A text: 6, where its baseline starts (or its middle or end is, by
    // text-anchor), its size, colour, anchor and weight, and its UTF-8
    // bytes, counted (spacetime's labels). The platform draws and places
    // it, as it measures a box's text. No shape to hit (op0 stays 0).
    size_t n = 0; for (int j = 0; j < e->nk; j++) if (!e->kids[j]->tag && e->kids[j]->s) n += strlen(e->kids[j]->s);
    if (!n) return;
    const char *an = tl_attr(e, "text-anchor");
    tl_op(d, 6); tl_pt(d, tl_at(e, "x"), tl_at(e, "y"));
    tl_op(d, e->c.size * d->s); tl_op(d, tl_alpha(e->c.fill, e->c.fop));
    tl_op(d, an && !strcmp(an, "middle") ? 1 : an && !strcmp(an, "end") ? 2 : 0); tl_op(d, e->c.bold);
    tl_op(d, (double)n);
    for (int j = 0; j < e->nk; j++) if (!e->kids[j]->tag && e->kids[j]->s) for (const unsigned char *q = (const unsigned char *)e->kids[j]->s; *q; q++) tl_op(d, *q);
    return;
  }
  else return;
  if (d->n == at) return;
  e->op0 = at;
  const tl_css *c = &e->c;
  // A line has no inside to fill.
  tl_op(d, 5); tl_op(d, strcmp(t, "line") ? tl_alpha(c->fill, c->fop) : 0); tl_op(d, tl_alpha(c->stroke, c->sop));
  tl_op(d, c->sw * d->s); tl_op(d, c->dash[0] * d->s); tl_op(d, c->dash[1] * d->s); tl_op(d, c->join);
  e->op1 = d->n;
}
// A canvas's marks as draw ops, in order (G2, html.ts paintMarks): a
// colour that isn't one paints nothing.
static uint32_t tl_mk_colour(tl_n *e, const double *w) { const char *p = e->mkt + (size_t)w[0]; uint32_t c = tl_colour(p, p + (size_t)w[1]); return c == 1 ? 0 : c; }
static void tl_canvas(tl_n *e, tl_ops *d) {
  for (size_t i = 0; i < e->nmk; i++) {
    const double *w = e->mk + i * 11;
    uint32_t col = tl_mk_colour(e, w + 7);
    if (!col) continue;
    switch ((int)w[0]) {
      case 0: if (w[3] > 0) { tl_op(d, 7); tl_pt(d, w[1], w[2]); tl_op(d, w[3] * d->s); tl_op(d, col); } break;
      case 1:
        if (w[3] > 0 && w[4] > 0) {
          tl_mv(d, w[1], w[2]); tl_ln(d, w[1] + w[3], w[2]); tl_ln(d, w[1] + w[3], w[2] + w[4]); tl_ln(d, w[1], w[2] + w[4]); tl_op(d, 4);
          tl_op(d, 5); tl_op(d, col); tl_op(d, 0); tl_op(d, 0); tl_op(d, 0); tl_op(d, 0); tl_op(d, 0);
        }
        break;
      case 2: if (w[5] > 0) { tl_op(d, 8); tl_pt(d, w[1], w[2]); tl_pt(d, w[3], w[4]); tl_op(d, w[5] * d->s); tl_op(d, col); } break;
      case 3: {
        size_t n = (size_t)w[10];
        if (!n) break;
        tl_op(d, 6); tl_pt(d, w[1], w[2]); tl_op(d, w[3] * d->s); tl_op(d, col); tl_op(d, 0); tl_op(d, 0); tl_op(d, (double)n);
        for (const unsigned char *q = (const unsigned char *)e->mkt + (size_t)w[9], *z = q + n; q < z; q++) tl_op(d, *q);
        break;
      }
    }
  }
}
// A canvas painted again: its marks kept, and drawn after the layout.
static void tl_marks(void *c, void *x, const double *m, size_t n, const char *t, size_t tn) {
  (void)c; tl_n *e = x;
  free(e->mk); free(e->mkt);
  e->mk = malloc(sizeof *m * (n * 11 + 1)); memcpy(e->mk, m, sizeof *m * n * 11); e->nmk = n;
  e->mkt = malloc(tn + 1); memcpy(e->mkt, t, tn); e->mkt[tn] = 0;
}
// A canvas's frame (G29f1), to the screen's GPU at once.
static void tl_frame(void *c, void *x, const ters_pass *p, size_t n) {
  (void)c; tl_n *e = x; double vb[4];
  if (!tl_ui->gpu) return;
  if (!tl_viewbox(e, vb)) { vb[2] = 300; vb[3] = 150; }
  tl_ui->gpu(tl_ui->ctx, e->view, vb[2], vb[3], p, n);
}
// A picture's shapes to the screen, when they changed.
static void tl_picture(tl_n *e) {
  const tl_css *c = &e->c;
  double l = c->pad[3] + c->bw, t = c->pad[0] + c->bw, cw = e->w - c->pad[1] - c->pad[3] - 2 * c->bw, ch = e->h - c->pad[0] - c->pad[2] - 2 * c->bw, vb[4];
  if (cw < 0) cw = 0;
  if (ch < 0) ch = 0;
  if (!tl_viewbox(e, vb)) { vb[0] = vb[1] = 0; vb[2] = cw > 0 ? cw : 1; vb[3] = ch > 0 ? ch : 1; }
  tl_ops d = { 0, 0, 0, 1, 0, 0 };
  d.s = cw / vb[2] < ch / vb[3] ? cw / vb[2] : ch / vb[3];
  d.tx = l + (cw - vb[2] * d.s) / 2 - vb[0] * d.s; d.ty = t + (ch - vb[3] * d.s) / 2 - vb[1] * d.s;
  e->fit[0] = d.s; e->fit[1] = d.tx; e->fit[2] = d.ty;
  for (int j = 0; j < e->nk; j++) tl_shapes(e->kids[j], &d);
  if (e->mk) tl_canvas(e, &d);
  if (e->drawn && d.n == e->ndrawn && !memcmp(d.o, e->drawn, sizeof *d.o * d.n)) { free(d.o); return; }
  free(e->drawn); e->drawn = d.o ? d.o : malloc(sizeof(double)); e->ndrawn = d.n;
  if (tl_ui->draw) tl_ui->draw(tl_ui->ctx, e->view, e->drawn, e->ndrawn);
}
static void tl_hide(tl_n *e) { e->lay = e->lay_sub = e->relaid = 0; tl_place(e, 0, 0, 0, 0, 0); for (int j = 0; j < e->nk; j++) tl_hide(e->kids[j]); }
// How far right and down the absolutely placed boxes in k reach (k too),
// against the box k is placed in: each box's, once, from its children's
// (C300; -1e300, none).
// Its children's, kept in ki, worked out again only where something
// below changed or moved (C300c).
static void tl_reaches(tl_n *k) {
  k->rr[0] = k->rr[1] = -1e300;
  if (!k->tag || k->c.display == TL_NONE) return;
  int contents = k->c.display == TL_CONTENTS;
  double x = contents ? 0 : k->x, y = contents ? 0 : k->y;
  if (!contents && k->c.pos == 2) { k->rr[0] = x + k->w; k->rr[1] = y + k->h; }
  if (!contents && tl_pic(k)) return;
  if (!TL_KEEP || k->lay_sub || k->an_sub || k->relaid || !k->r_done) {
    k->r_done = 1;
    k->ki[0] = k->ki[1] = -1e300;
    for (int j = 0; j < k->nk; j++) {
      tl_n *c = k->kids[j];
      tl_reaches(c);
      if (c->rr[0] > k->ki[0]) k->ki[0] = c->rr[0];
      if (c->rr[1] > k->ki[1]) k->ki[1] = c->rr[1];
    }
  }
  if (k->ki[0] + x > k->rr[0]) k->rr[0] = k->ki[0] + x;
  if (k->ki[1] + y > k->rr[1]) k->rr[1] = k->ki[1] + y;
}
// Each box to the screen: its place against its parent's view. Below a
// box nothing in changed, moved or animates, as it was shown (C300c).
static int tl_kept(tl_n *e, int me) {
  int kept = TL_KEEP && !e->lay_sub && !e->an_sub && !e->relaid && (e->sent & 1) && e->s_me == me;
  e->s_me = me; e->lay = e->lay_sub = e->relaid = 0;
  return kept;
}
static void tl_show(tl_n *e, double dx, double dy, int shown) {
  if (!e->tag) {
    static tl_css none;
    if (!none.size) tl_defaults(&none, "span", 0);
    tl_font(e, e->parent ? &e->parent->c : &none);
    // A text's width and a pixel more, so a platform's own measure
    // rounding doesn't wrap it.
    tl_place(e, e->x + dx, e->y + dy, e->w + 1, e->h, shown && e->h > 0);
    return;
  }
  int me = shown && e->c.display != TL_NONE;
  if (e->c.display == TL_CONTENTS) {
    // No box: a view as big as its parent's, at its top left, and its
    // children placed as they were laid out, against the parent; shown 2,
    // so a click on no child of it goes to what is below it, as a
    // browser's would (a pointer finds no box of its own).
    int kept = tl_kept(e, me);
    tl_place(e, 0, 0, e->parent ? e->parent->w : tl_width, e->parent ? e->parent->h : 0, me ? 2 : 0);
    tl_paint(e, 0, 0, 0, 0);
    if (!kept) for (int j = 0; j < e->nk; j++) tl_show(e->kids[j], 0, 0, me);
    return;
  }
  // A box that paints nothing is told it is as big as the absolutely
  // placed boxes inside it reach: a phone only gives a touch to a view inside its parent's
  // bounds, and a browser finds an absolutely placed box under a finger
  // wherever its parents are (tumble's tiles, in a div 0 high).
  int kept = tl_kept(e, me);
  double rw = e->w, rh = e->h;
  if (!e->c.bg && !e->c.bw && !tl_pic(e)) for (int j = 0; j < e->nk; j++) { if (e->kids[j]->rr[0] > rw) rw = e->kids[j]->rr[0]; if (e->kids[j]->rr[1] > rh) rh = e->kids[j]->rr[1]; }
  double ax = 0, ay = 0, as = 1, ao = 1;
  if (e->an[0] && !e->aend && e->as > 0) ax = e->ax, ay = e->ay, as = e->as, ao = e->ao;
  if (as != 1) { ax += (1 - as) * e->w / 2; ay += (1 - as) * e->h / 2; rw *= as; rh *= as; }
  tl_place(e, e->x + dx + ax, e->y + dy + ay, rw, rh, me);
  uint32_t bg = e->c.bg, bc = e->c.bc;
  if (ao < 1) { bg = (uint32_t)((bg >> 24) * ao) << 24 | (bg & 0xFFFFFFu); bc = (uint32_t)((bc >> 24) * ao) << 24 | (bc & 0xFFFFFFu); }
  tl_paint(e, bg, e->c.radius * as, e->c.bw * as, bc);
  tl_font(e, &e->c);
  if (tl_ui->clip && (!(e->sent & 8) || e->sent_clip != e->c.clip)) { e->sent |= 8; e->sent_clip = e->c.clip; tl_ui->clip(tl_ui->ctx, e->view, e->c.clip); }
  if (tl_ui->sides) {
    double sd[5] = { e->c.side[0] * as, e->c.side[1] * as, e->c.side[2] * as, e->c.side[3] * as, e->c.sidec };
    if (((e->sent & 32) || sd[0] || sd[1] || sd[2] || sd[3]) && (!(e->sent & 32) || memcmp(sd, e->sent_side, sizeof sd))) { e->sent |= 32; memcpy(e->sent_side, sd, sizeof sd); tl_ui->sides(tl_ui->ctx, e->view, sd, e->c.sidec); }
  }
  if (tl_ui->outline && (e->c.npoly || (e->sent & 64))) {
    double o[25] = { e->c.npoly };
    for (int i = 0; i < e->c.npoly; i++) { const double *q = e->c.poly[i]; o[1 + 2 * i] = (q[1] ? e->w * q[0] / 100 : q[0]) * as; o[2 + 2 * i] = (q[3] ? e->h * q[2] / 100 : q[2]) * as; }
    if (!(e->sent & 64) || memcmp(o, e->sent_outline, sizeof o)) { e->sent |= 64; memcpy(e->sent_outline, o, sizeof o); tl_ui->outline(tl_ui->ctx, e->view, o + 1, (size_t)e->c.npoly); }
  }
  if (tl_ui->scroll && e->c.clip == 2 && (!(e->sent & 16) || e->sent_inside != e->inside)) { e->sent |= 16; e->sent_inside = e->inside; tl_ui->scroll(tl_ui->ctx, e->view, e->inside); }
  if (tl_pic(e)) { for (int j = 0; j < e->nk; j++) tl_hide(e->kids[j]); if (me) tl_picture(e); return; }
  if (!kept) for (int j = 0; j < e->nk; j++) tl_show(e->kids[j], 0, 0, me);
}
// The box whose reveal was set, shown in the nearest box round it that
// scrolls, or the page: its top and bottom there, a display: contents
// box adding nothing, as it is placed at its parent's top left. Nothing
// when it, or a box round it, isn't shown.
static void tl_reveal(void) {
  tl_n *e = tl_revealing, *p;
  tl_revealing = 0;
  if (!e || !tl_ui->reveal) return;
  double y = 0;
  for (p = e; p; p = p->parent) {
    if (p->c.display == TL_NONE) return;
    if (p != e && p->c.clip == 2) break;
    if (p->c.display != TL_CONTENTS) y += p->y;
    if (p == tl_root) break;
  }
  if (!p) return;
  tl_n *box = p != tl_root || (p != e && p->c.clip == 2) ? p : 0;
  for (; p != tl_root; p = p->parent) if (!p || p->c.display == TL_NONE) return;
  tl_ui->reveal(tl_ui->ctx, box ? box->view : 0, y, y + e->h);
}
// The style sheets: the texts of the page's style elements.
static void tl_sheets(tl_n *e, char **out, size_t *n) {
  if (!e->tag) return;
  if (!strcmp(e->tag, "style")) for (int j = 0; j < e->nk; j++) if (!e->kids[j]->tag) { size_t m = strlen(e->kids[j]->s); *out = realloc(*out, *n + m + 2); memcpy(*out + *n, e->kids[j]->s, m); *n += m; (*out)[(*n)++] = '\n'; (*out)[*n] = 0; }
  for (int j = 0; j < e->nk; j++) tl_sheets(e->kids[j], out, n);
}
// The page laid out again, tl_width wide, and shown.
static int tl_step(tl_n *e, double now, tl_n **out, int *nout, int most);
static void tl_layout(void) {
  if (!tl_root) return;
  // The sheets gathered again when a text or the boxes changed, and read
  // again when they differ (or first).
  static int read;
  char *sheet = 0; size_t n = 0;
  // Read again too when the window's dark or width (in a media query) changed.
  int again = tl_reread; tl_reread = 0;
  if (tl_texts_changed || !read || again) tl_sheets(tl_root, &sheet, &n);
  else n = tl_sheet_n, sheet = tl_sheet;
  tl_texts_changed = 0;
  if (sheet == tl_sheet && read) {}
  else if (again || !read || n != tl_sheet_n || (n && memcmp(sheet, tl_sheet, n))) {
    read = 1; tl_media_w = 0;
    free(tl_sheet); tl_sheet = sheet; tl_sheet_n = n;
    tl_salt_sheet++;
    free(tl_rules); tl_rules = 0; tl_nrules = 0;
    free(tl_kfs); tl_kfs = 0; tl_nkf = 0;
    // The page's base sheet first, as a page from build-web has it
    // (ters/src/lang/page-base.ts), then the page's own.
    int order = 0;
    tl_parse(tl_base, tl_base + strlen(tl_base), &order);
    if (sheet) tl_parse(sheet, sheet + n, &order);
  } else free(sheet);
  // body, around the page, with the sheet's body rules.
  tl_n body; memset(&body, 0, sizeof body);
  body.tag = "body";
  tl_css none; tl_defaults(&none, "html", 0);
  tl_n html; memset(&html, 0, sizeof html); html.tag = "html"; html.c = none;
  for (int i = 0; i < tl_nrules; i++) if (!strcmp(tl_rules[i].tag, ":root") || !strcmp(tl_rules[i].tag, "html")) tl_decls(&html.c, tl_rules[i].decl, tl_rules[i].end);
  tl_style_of(&body, &html.c, 0);
  uint64_t salt = tl_h(tl_h(tl_h(tl_h(tl_salt_sheet, &tl_width, sizeof tl_width), &tl_height, sizeof tl_height), &tl_dark, sizeof tl_dark), &body.c, sizeof body.c);
  tl_all = salt != tl_salt; tl_salt = salt;
  tl_style_at(tl_root, &body.c, 0, 0, 0, 0, tl_all);
  // The root's own margins too (a page's main with margin: 24px), and its
  // top margin collapsed with body's where body has no padding or border
  // between them, as CSS does.
  tl_collapse(tl_root, 1);
  int am = tl_root->c.auto_ml && tl_root->c.auto_mr;
  tl_lay(tl_root, tl_width - body.c.mar[1] - body.c.mar[3] - body.c.pad[1] - body.c.pad[3] - (am ? 0 : tl_root->c.mar[1] + tl_root->c.mar[3]));
  double mx = body.c.mar[3] + body.c.pad[3] + tl_root->c.mar[3];
  if (am) mx = (tl_width - tl_root->w) / 2;
  tl_root->x = mx;
  tl_root->y = body.c.pad[0] || body.c.bw ? body.c.mar[0] + body.c.pad[0] + body.c.bw + tl_root->c.mar[0] : (body.c.mar[0] > tl_root->c.mar[0] ? body.c.mar[0] : tl_root->c.mar[0]);
  // An animation that started in this layout is shown where it starts,
  // not for a frame where it ends (Ersagun saw pieces flicker there).
  { int none = 0; tl_step(tl_root, tl_ms(), 0, &none, -1); }
  tl_reaches(tl_root);
  tl_show(tl_root, 0, 0, 1);
  uint32_t bg = body.c.bg ? body.c.bg : html.c.bg ? html.c.bg : (tl_dark ? 0xFF121212u : 0xFFFFFFFFu);
  tl_ui->page(tl_ui->ctx, tl_width, tl_root->y + tl_root->h + tl_root->c.mar[2] + body.c.mar[2] + body.c.pad[2], bg);
  tl_reveal();
}
// ---- Pointers in pictures (C199f): the shape under a point, as a
// browser finds it (pointer-events: a painted fill or stroke by default,
// or the stroke, the fill or both whatever is painted), the topmost
// first; a finger is wide, so the nearest within TL_SLOP when nothing is
// under it.
#define TL_SLOP 12
static double tl_seg(double px, double py, double ax, double ay, double bx, double by) {
  double dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l > 0 ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
  if (t < 0) t = 0;
  if (t > 1) t = 1;
  double x = ax + t * dx - px, y = ay + t * dy - py;
  return sqrt(x * x + y * y);
}
// How far (x, y) is from shape k's painted part: 0 when on it.
static double tl_far(tl_n *k, const double *o, double x, double y) {
  if (k->op1 < k->op0 + 7) return 1e300;
  uint32_t fill = (uint32_t)o[k->op1 - 6], stroke = (uint32_t)o[k->op1 - 5];
  double sw = o[k->op1 - 4];
  int pe = k->c.pe, byfill = pe == 2 || pe == 3 || (pe == 0 && fill >> 24), bystroke = pe == 1 || pe == 3 || (pe == 0 && stroke >> 24);
  if (pe == 4) return 1e300;
  double edge = 1e300, sx = 0, sy = 0, px = 0, py = 0; int in = 0;
  // Each segment (curves cut in 16), for the distance to the outline and
  // an even-odd count of crossings; each subpath closed for the fill.
#define TL_E(ax, ay, bx, by) do { double d_ = tl_seg(x, y, ax, ay, bx, by); if (d_ < edge) edge = d_; if (((ay) > y) != ((by) > y) && x < (ax) + ((y) - (ay)) * ((bx) - (ax)) / ((by) - (ay))) in ^= 1; } while (0)
  for (size_t i = k->op0; i < k->op1 - 7;) {
    int op = (int)o[i++];
    if (op == 1) { if ((px != sx || py != sy) && (py > y) != (sy > y) && x < px + (y - py) * (sx - px) / (sy - py)) in ^= 1; sx = px = o[i]; sy = py = o[i + 1]; i += 2; }
    else if (op == 2) { TL_E(px, py, o[i], o[i + 1]); px = o[i]; py = o[i + 1]; i += 2; }
    else if (op == 3) {
      double qx = px, qy = py;
      for (int s = 1; s <= 16; s++) {
        double t = s / 16.0, u = 1 - t;
        double nx = u * u * u * px + 3 * u * u * t * o[i] + 3 * u * t * t * o[i + 2] + t * t * t * o[i + 4];
        double ny = u * u * u * py + 3 * u * u * t * o[i + 1] + 3 * u * t * t * o[i + 3] + t * t * t * o[i + 5];
        TL_E(qx, qy, nx, ny); qx = nx; qy = ny;
      }
      px = o[i + 4]; py = o[i + 5]; i += 6;
    }
    else if (op == 4) { TL_E(px, py, sx, sy); px = sx; py = sy; }
    else break;
  }
  if ((px != sx || py != sy) && ((py > y) != (sy > y)) && x < px + (y - py) * (sx - px) / (sy - py)) in ^= 1;
#undef TL_E
  double r = 1e300;
  if (bystroke) { double d = edge - sw / 2; r = d < 0 ? 0 : d; }
  if (byfill) { double d = in ? 0 : edge; if (d < r) r = d; }
  return r;
}
// The shapes of picture e in the order they're drawn.
static int tl_drawn(tl_n *e, tl_n **out, int cap, int n) {
  for (int j = 0; j < e->nk && n < cap; j++) {
    tl_n *k = e->kids[j];
    if (!k->tag || k->c.display == TL_NONE) continue;
    if (!strcmp(k->tag, "g") || !strcmp(k->tag, "a")) n = tl_drawn(k, out, cap, n);
    else if (k->op1 > k->op0) out[n++] = k;
  }
  return n;
}
static tl_n *tl_find_view(tl_n *e, void *view) {
  if (!e || !e->tag) return 0;
  if (e->view == view) return e;
  for (int j = 0; j < e->nk; j++) { tl_n *r = tl_find_view(e->kids[j], view); if (r) return r; }
  return 0;
}
// ---- Animations (C199f): a box's @keyframes from and to, eased (CSS's
// ease), moving it (transform: translate, scale) and fading it (opacity)
// as the clock goes; at the end, animationend for it and the boxes round
// it, as a browser bubbles it.
static double tl_bez(double a, double b, double t) { return 3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t; }
static double tl_ease(double x) {
  double lo = 0, hi = 1;
  for (int i = 0; i < 30; i++) { double m = (lo + hi) / 2; if (tl_bez(.25, .25, m) < x) lo = m; else hi = m; }
  return tl_bez(.1, 1, (lo + hi) / 2);
}
// What a keyframe's declarations do: moved by x, y, scaled by s, opacity o.
static void tl_frame_of(tl_n *el, const char *d, const char *de, double *x, double *y, double *sc, double *o) {
  *x = *y = 0; *sc = *o = 1;
  if (!d) return;
  tl_vars_of = el;
  char *r = tl_resolve(d, de);
  tl_vars_of = 0;
  const char *t = strstr(r, "translate("), *s = strstr(r, "scale("), *op = strstr(r, "opacity");
  if (t) { int ok = 1; const char *a; *x = tl_len(t + 10, r + strlen(r), el->c.size, &ok, &a); a = tl_ws(a, r + strlen(r)); if (*a == ',') a++; ok = 1; double yy = tl_len(a, r + strlen(r), el->c.size, &ok, 0); if (ok == 1) *y = yy; }
  if (s) *sc = strtod(s + 6, 0);
  if (op) { const char *c = strchr(op, ':'); if (c) *o = strtod(c + 1, 0); }
  free(r);
}
// Each running animation moved on to now; the boxes whose ended into out
// (most < 0: none end, only where each is now is worked out).
static int tl_step(tl_n *e, double now, tl_n **out, int *nout, int most) {
  if (!e->tag || e->c.display == TL_NONE || (TL_KEEP && !e->an_sub)) return 0;
  int any = 0;
  tl_kf *k = e->an[0] && !e->aend ? tl_kf_of(e->an) : 0;
  if (k) {
    double p = e->c.adur > 0 ? (now - e->a0 - e->c.adelay) / e->c.adur : 1;
    if (p >= 1 && most < 0) any = 1;
    else if (p >= 1) { e->aend = 1; if (*nout < most) out[(*nout)++] = e; }
    else if (p < 0) { e->ax = e->ay = 0; e->as = e->ao = 1; any = 1; }
    else {
      double x0, y0, s0, o0, x1, y1, s1, o1, q = tl_ease(p);
      tl_frame_of(e, k->from, k->from_e, &x0, &y0, &s0, &o0);
      tl_frame_of(e, k->to, k->to_e, &x1, &y1, &s1, &o1);
      e->ax = x0 + (x1 - x0) * q; e->ay = y0 + (y1 - y0) * q; e->as = s0 + (s1 - s0) * q; e->ao = o0 + (o1 - o0) * q;
      any = 1;
    }
  }
  for (int j = 0; j < e->nk; j++) any |= tl_step(e->kids[j], now, out, nout, most);
  return any;
}
// step 0: whether an animation is running. Otherwise each moves on to
// now and is shown, and the ends are told. Whether any still runs.
static int tl_running(tl_n *e) {
  if (!e->tag || e->c.display == TL_NONE || (TL_KEEP && !e->an_sub)) return 0;
  if (e->an[0] && !e->aend && tl_kf_of(e->an)) return 1;
  for (int j = 0; j < e->nk; j++) if (tl_running(e->kids[j])) return 1;
  return 0;
}
static int tl_moving(int step) {
  if (!tl_root) return 0;
  if (!step) return tl_running(tl_root);
  tl_n *ended[256]; int n = 0;
  tl_step(tl_root, tl_ms(), ended, &n, 256);
  tl_reaches(tl_root);
  tl_show(tl_root, 0, 0, 1);
  // Their handlers, found before any runs (a handler may draw them again).
  int hs[256], m = 0;
  for (int i = 0; i < n; i++) for (tl_n *a = ended[i]; a; a = a->parent) for (int j = 0; j < a->np && m < 256; j++) if (!strcmp(a->pev[j], "animationend")) hs[m++] = a->ph[j];
  for (int j = 0; j < m; j++) ters_page_event(hs[j], "", 0, "", 0, 0, 0, 0);
  return tl_running(tl_root);
}
// A pointer at (x, y) in picture view's box: kind 0 down, 1 move, 2 up
// (and then leave, as a finger leaves when it lifts), 3 cancelled. The
// handlers of the shape under it and of the groups and picture round it,
// with the point in the picture's units. Whether any listened.
static int ters__ui_pointer(void *view, int kind, double x, double y) {
  tl_n *e = tl_find_view(tl_root, view);
  if (!e || !e->drawn) return 0;
  tl_n *shapes[1024]; int n = tl_drawn(e, shapes, 1024, 0);
  tl_n *hit = 0; double best = TL_SLOP;
  for (int j = n; j-- > 0;) { double d = tl_far(shapes[j], e->drawn, x, y); if (d == 0) { hit = shapes[j]; break; } if (d < best) { best = d; hit = shapes[j]; } }
  if (!hit) hit = e;
  static const char *names[][2] = { { "pointerdown", 0 }, { "pointermove", 0 }, { "pointerup", "pointerleave" }, { "pointercancel", "pointerleave" } };
  int hs[64], m = 0;
  for (int w = 0; w < 2; w++) {
    const char *name = kind >= 0 && kind < 4 ? names[kind][w] : 0;
    if (!name) continue;
    for (tl_n *a = hit; a; a = a == e ? 0 : a->parent) for (int j = 0; j < a->np && m < 64; j++) if (!strcmp(a->pev[j], name)) hs[m++] = a->ph[j];
  }
  double s = e->fit[0] > 0 ? e->fit[0] : 1, ux = (x - e->fit[1]) / s, uy = (y - e->fit[2]) / s;
  for (int j = 0; j < m; j++) ters_page_event(hs[j], "", 0, "", 0, ux, uy, 0);
  return m > 0;
}
// The pointer over view, the innermost box under it (0: over none, or
// out of the window), as a desktop's screen tells it when that changes
// (C298): the boxes it left lose :hover and hear pointerleave, innermost
// first, and the ones it entered gain it and hear pointerenter, outermost
// first, as a browser's. The boxes hovered are a path from the root.
static int tl_hover_rules(void) {
  for (int i = 0; i < tl_nrules; i++) {
    if (tl_rules[i].pseudo & TL_HOVER) return 1;
    for (int j = 0; j < tl_rules[i].nup; j++) if (tl_rules[i].up[j].pseudo & TL_HOVER) return 1;
  }
  return 0;
}
static void ters__ui_hover(void *view) {
  if (!tl_root) return;
  tl_n *e = view ? tl_find_view(tl_root, view) : 0;
  tl_n *now[64], *was[64]; int nn = 0, nw = 0;
  for (tl_n *a = e; a && a->tag && nn < 64; a = a->parent) now[nn++] = a;
  for (tl_n *a = tl_root; a && a->hover && nw < 64;) {
    was[nw++] = a;
    tl_n *next = 0;
    for (int j = 0; j < a->nk && !next; j++) if (a->kids[j]->tag && a->kids[j]->hover) next = a->kids[j];
    a = next;
  }
  int hs[64], m = 0, changed = 0;
  // Left, innermost first (was runs from the root in).
  for (int i = nw; i-- > 0;) {
    int still = 0; for (int k = 0; k < nn; k++) if (now[k] == was[i]) still = 1;
    if (still) continue;
    was[i]->hover = 0; changed = 1; tl_dirty(was[i], TL_DIRTY);
    for (int j = 0; j < was[i]->np && m < 64; j++) if (!strcmp(was[i]->pev[j], "pointerleave")) hs[m++] = was[i]->ph[j];
  }
  // Entered, outermost first (now runs from e out).
  for (int i = nn; i-- > 0;) {
    if (now[i]->hover) continue;
    now[i]->hover = 1; changed = 1; tl_dirty(now[i], TL_DIRTY);
    for (int j = 0; j < now[i]->np && m < 64; j++) if (!strcmp(now[i]->pev[j], "pointerenter")) hs[m++] = now[i]->ph[j];
  }
  if (changed && tl_hover_rules()) tl_layout();
  for (int j = 0; j < m; j++) ters_page_event(hs[j], "", 0, "", 0, 0, 0, 0);
}
// An element a part drew again: its animation starts again (as a
// browser's new element's would) when it next has one.
static void tl_renew(void *c, void *x) { (void)c; ((tl_n *)x)->an[0] = 0; tl_dirty(x, TL_RENEW); }
static double tl_sound(void *c, int n, int on, int mic, const char *a, size_t an) { (void)c; return tl_ui->sound ? tl_ui->sound(tl_ui->ctx, n, on, mic, a, an) : 0; }
static ters_host tl_host = { 0, tl_element, tl_text, tl_set_text, tl_set_attribute, tl_remove_attribute, tl_append, tl_clear, tl_listen, tl_gone, tl_renew, tl_sound, tl_marks, tl_frame };
// main's page on screen ui, width wide and height high (in the units its
// texts measure in), dark or not: the root's view.
static int tl_ask(const char *what, size_t n) { return tl_ui->ask(tl_ui->ctx, what, n); }
static void *ters__ui_start(ters_ui *ui, double width, double height, int dark) {
  tl_ui = ui; tl_width = width; tl_height = height; tl_dark = dark;
  if (ui->ask) ters_asker = tl_ask;
  ters_after = tl_layout;
  ters_moving = tl_moving;
  tl_root = ters_page_start(&tl_host);
  if (!tl_root) return 0;
  tl_layout();
  return tl_root->view;
}
// The window's size or colour scheme changed.
static void ters__ui_resize(double width, double height, int dark) {
  if (tl_media_w && width != tl_width) tl_reread = 1;
  tl_width = width; tl_height = height;
  if (dark != tl_dark) { tl_dark = dark; tl_reread = 1; }
  tl_layout();
}
// Each way in, under the page's lock (C217).
int ters_ui_pointer(void *view, int kind, double x, double y) { ters_page_lock(); int r = ters__ui_pointer(view, kind, x, y); ters_page_unlock(); return r; }
void ters_ui_hover(void *view) { ters_page_lock(); ters__ui_hover(view); ters_page_unlock(); }
void *ters_ui_start(ters_ui *ui, double width, double height, int dark) { ters_page_lock(); void *r = ters__ui_start(ui, width, height, dark); ters_page_unlock(); return r; }
void ters_ui_resize(double width, double height, int dark) { ters_page_lock(); ters__ui_resize(width, height, dark); ters_page_unlock(); }
`;

// A screen for tests (C199d): it keeps each box's place and paint, and
// prints them, one box a line, after the page starts and after each thing
// done to it (as HEADLESS_C's actions: click:ID, keydown:ID:KEY,
// input:ID:TEXT, pointerdown:ID:X,Y and pointermove:ID:X,Y (X, Y from its
// top left), frames:N:MS (N frames MS apart on a clock of its own, which
// animations run on), and pointer:down|move|up:X,Y at a point on the page,
// in a picture, hover:ID, the pointer over that box (hover:- over none),
// and latency:S, a sound's latency in seconds). Texts
// measure as if each character were half a font size wide, so places
// that hang on texts are near a browser's, not equal.
// The first arguments may be width:N (360 by default), height:N (none by
// default, so 100vh is 640) and dark.
export const UI_HEADLESS_C = String.raw`
typedef struct uv { char *tag, *s, *hint, *gpu, **ev; int *eh, ne, nk, shown, bold, clip, nout; double inside, scrolled, side[4], out[24]; uint32_t sidec; struct uv **kids; double x, y, w, h, size, radius, border, *ops; size_t nops; uint32_t bg, color; } uv;
static uv *u_new(const char *tag, size_t tn, const char *s, size_t n) { uv *v = calloc(1, sizeof *v); if (tag) v->tag = tl_dup(tag, tn); if (s) v->s = tl_dup(s, n); return v; }
static void *u_box(void *c, const char *t, size_t n) { (void)c; return u_new(t, n, 0, 0); }
static void *u_text(void *c, const char *s, size_t n) { (void)c; return u_new(0, 0, s, n); }
static void u_set_text(void *c, void *x, const char *s, size_t n) { (void)c; uv *v = x; free(v->s); v->s = tl_dup(s, n); }
static void u_set_value(void *c, void *x, const char *s, size_t n) { (void)c; (void)x; (void)s; (void)n; }
static void u_append(void *c, void *p, void *k) { (void)c; uv *v = p; v->kids = realloc(v->kids, sizeof *v->kids * (size_t)(v->nk + 1)); v->kids[v->nk++] = k; }
static void u_clear(void *c, void *p) { (void)c; ((uv *)p)->nk = 0; }
static void u_listen(void *c, void *x, const char *ev, size_t n, int h) {
  (void)c; uv *v = x;
  v->ev = realloc(v->ev, sizeof *v->ev * (size_t)(v->ne + 1)); v->eh = realloc(v->eh, sizeof *v->eh * (size_t)(v->ne + 1));
  v->ev[v->ne] = tl_dup(ev, n); v->eh[v->ne++] = h;
}
// The box with the focus (autofocus).
static uv *u_focused;
static void u_gone(void *c, void *x) { (void)c; uv *v = x; if (u_focused == v) u_focused = 0; for (int j = 0; j < v->ne; j++) free(v->ev[j]); free(v->ev); free(v->eh); free(v->kids); free(v->tag); free(v->s); free(v->hint); free(v->ops); free(v); }
// A canvas's frame (G29f1): what each pass draws, a line each, its words
// summed (FNV-1a), printed under the canvas.
static uint32_t u_fnv(uint32_t h, const uint32_t *w, size_t n) { for (size_t i = 0; i < n; i++) { h ^= w[i]; h *= 16777619u; } return h; }
// Built with -DTERS_GPU_SHOT, each frame is drawn offscreen too (G29f2,
// c-gpu.ts GPU_SHOT_C).
#ifdef TERS_GPU_SHOT
static void tg_shot(double w, double h, const ters_pass *p, size_t n);
#endif
static void u_gpu(void *c, void *x, double w, double h, const ters_pass *p, size_t n) {
  (void)c; uv *v = x;
#ifdef TERS_GPU_SHOT
  tg_shot(w, h, p, n);
#endif
  size_t cap = 256 + n * 128, at = 0;
  for (size_t i = 0; i < n; i++) cap += p[i].n * 160 + p[i].tn + p[i].cn;
  free(v->gpu); v->gpu = malloc(cap);
  at += (size_t)snprintf(v->gpu + at, cap - at, "frame %g %g", w, h);
  for (size_t i = 0; i < n; i++) {
    if (p[i].copy) { at += (size_t)snprintf(v->gpu + at, cap - at, "\n  pass copy"); continue; }
    at += (size_t)snprintf(v->gpu + at, cap - at, "\n  pass %.*s %d %d clear %.*s%s", p[i].target ? (int)p[i].tn : 6, p[i].target ? p[i].target : "screen", p[i].width, p[i].height, (int)p[i].cn, p[i].clear, p[i].depth ? " depth" : "");
    for (size_t j = 0; j < p[i].n; j++) {
      const ters_drawn *d = &p[i].draws[j]; const ters_draw_site *s = d->s;
      uint32_t hu = u_fnv(2166136261u, d->caps, (size_t)s->caps), hi = u_fnv(2166136261u, d->instances, (size_t)d->n * (size_t)s->instance), hm = u_fnv(u_fnv(2166136261u, d->corners, (size_t)d->ncorners * (size_t)s->corner), d->triangles, d->ntriangles);
      at += (size_t)snprintf(v->gpu + at, cap - at, "\n    draw %d instances %u corners %u triangles %u caps %08X items %08X mesh %08X", d->site, d->n, d->ncorners, d->ntriangles / 3, hu, hi, hm);
    }
  }
}
static void u_draw(void *c, void *x, const double *ops, size_t n) { (void)c; uv *v = x; free(v->ops); v->ops = malloc(sizeof *ops * (n + 1)); memcpy(v->ops, ops, sizeof *ops * n); v->nops = n; }
static void u_clip(void *c, void *x, int on) { (void)c; ((uv *)x)->clip = on; }
static void u_scroll(void *c, void *x, double inside) { (void)c; ((uv *)x)->inside = inside; }
static void u_sides(void *c, void *x, const double *w, uint32_t colour) { (void)c; uv *v = x; memcpy(v->side, w, sizeof v->side); v->sidec = colour; }
static void u_outline(void *c, void *x, const double *xy, size_t n) { (void)c; uv *v = x; v->nout = (int)n; memcpy(v->out, xy, sizeof *xy * 2 * n); }
static void u_place(void *c, void *x, double px, double py, double w, double h, int shown) { (void)c; uv *v = x; v->x = px; v->y = py; v->w = w; v->h = h; v->shown = shown; }
static void u_paint(void *c, void *x, uint32_t bg, double radius, double border, uint32_t bc) { (void)c; (void)bc; uv *v = x; v->bg = bg; v->radius = radius; v->border = border; }
static void u_font(void *c, void *x, double size, int bold, uint32_t color, int align, double line) { (void)c; (void)align; (void)line; uv *v = x; v->size = size; v->bold = bold; v->color = color; }
static double u_cw(const char *s, size_t n, double size) { size_t k = 0; for (size_t j = 0; j < n; j++) if ((s[j] & 0xC0) != 0x80) k++; return (double)k * size / 2; }
// Words wrapped greedily at width.
static void u_measure(void *c, const char *s, size_t n, double size, int bold, double width, double *w, int *lines) {
  (void)c; (void)bold;
  double line = 0, most = 0; int k = 1;
  for (size_t j = 0; j < n;) {
    size_t e = j; while (e < n && s[e] != ' ') e++;
    double ww = u_cw(s + j, e - j, size), sp = e < n ? size / 2 : 0;
    if (line > 0 && line + ww > width + 0.01) { k++; if (line - size / 2 > most) most = line - size / 2; line = 0; }
    line += ww + sp;
    j = e < n ? e + 1 : e;
  }
  if (line > 0 && n && s[n - 1] == ' ') line -= size / 2;
  if (line > most) most = line;
  *w = most; *lines = k;
}
static double u_pw, u_ph; static uint32_t u_pbg;
static void u_focus(void *c, void *v) { (void)c; u_focused = v; }
static void u_page(void *c, double w, double h, uint32_t bg) { (void)c; u_pw = w; u_ph = h; u_pbg = bg; }
// What a screen does with reveal (C320b): the box, or the page in a
// window u_wh high (none given: no scrolling), scrolled the least that
// shows top to bottom, the top when it can't show both.
static double u_wh, u_scrolled;
static double u_least(double now, double top, double bottom, double h, double most) {
  if (bottom - now > h) now = bottom - h;
  if (top < now) now = top;
  return fmax(0, fmin(now, fmax(0, most - h)));
}
static void u_hint(void *c, void *x, const char *s, size_t n) { (void)c; uv *v = x; free(v->hint); v->hint = n ? tl_dup(s, n) : 0; }
static void u_reveal(void *c, void *x, double top, double bottom) {
  (void)c; uv *v = x;
  if (v) v->scrolled = u_least(v->scrolled, top, bottom, v->h, v->inside);
  else if (u_wh) u_scrolled = u_least(u_scrolled, top, bottom, u_wh, u_ph);
}
// Each box and text shown, at its place on the page.
static void u_print(uv *v, double dx, double dy, int depth) {
  if (!v->shown) return;
  double x = dx + v->x, y = dy + v->y;
  printf("%*s%s %g %g %g %g", 2 * depth, "", v->tag ? v->tag : "text", x, y, v->w, v->h);
  if (v->tag && v->bg) printf(" bg %08X", (unsigned)v->bg);
  if (v->tag && v->radius) printf(" radius %g", v->radius);
  if (v->tag && v->border) printf(" border %g", v->border);
  if (v->tag && v->clip) printf(" clip");
  if (v->tag && v->clip == 2) printf(" scroll %g", v->inside);
  if (v->tag && v->clip == 2 && v->scrolled) printf(" scrolled %g", v->scrolled);
  if (v->tag && (v->side[0] || v->side[1] || v->side[2] || v->side[3])) printf(" sides %g %g %g %g %08X", v->side[0], v->side[1], v->side[2], v->side[3], v->sidec);
  if (v->tag && v->nout) { printf(" outline"); for (int i = 0; i < v->nout; i++) printf(" %g,%g", v->out[2 * i], v->out[2 * i + 1]); }
  if (!v->tag) printf(" %g%s %08X \"%s\"", v->size, v->bold ? " bold" : "", (unsigned)v->color, v->s);
  if (v->hint) printf(" hint \"%s\"", v->hint);
  if (v == u_focused) printf(" focus");
  putchar('\n');
  if (v->gpu) printf("%*s%s\n", 2 * depth + 2, "", v->gpu);
  // A picture's shapes, one a line: the box round its points on the page
  // (a curve's control points too), and its paint.
  double lo[2] = { 1e300, 1e300 }, hi[2] = { -1e300, -1e300 };
  for (size_t i = 0; i < v->nops;) {
    int op = (int)v->ops[i++], m = op == 1 || op == 2 ? 2 : op == 3 ? 6 : 0;
    if (op == 6) {
      // A text: where it's anchored on the page, its size, colour, anchor
      // (0 start, 1 middle, 2 end), weight and itself.
      size_t len = (size_t)v->ops[i + 6];
      printf("%*stext-shape %g %g %g %08X %d%s \"", 2 * depth + 2, "", v->ops[i] + x, v->ops[i + 1] + y, v->ops[i + 2], (unsigned)v->ops[i + 3], (int)v->ops[i + 4], v->ops[i + 5] ? " bold" : "");
      for (size_t k = 0; k < len; k++) putchar((int)v->ops[i + 7 + k]);
      printf("\"\n");
      i += 7 + len;
      continue;
    }
    if (op == 7) { printf("%*sdisk %g %g %g %08X\n", 2 * depth + 2, "", v->ops[i] + x, v->ops[i + 1] + y, v->ops[i + 2], (unsigned)v->ops[i + 3]); i += 4; continue; }
    if (op == 8) { printf("%*ssegment %g %g %g %g width %g %08X\n", 2 * depth + 2, "", v->ops[i] + x, v->ops[i + 1] + y, v->ops[i + 2] + x, v->ops[i + 3] + y, v->ops[i + 4], (unsigned)v->ops[i + 5]); i += 6; continue; }
    for (int k = 0; k < m; k++) { double z = v->ops[i + k] + (k % 2 ? y : x); if (z < lo[k % 2]) lo[k % 2] = z; if (z > hi[k % 2]) hi[k % 2] = z; }
    i += m;
    if (op == 5) {
      printf("%*sshape %g %g %g %g fill %08X stroke %08X width %g", 2 * depth + 2, "", lo[0], lo[1], hi[0] - lo[0], hi[1] - lo[1], (unsigned)v->ops[i], (unsigned)v->ops[i + 1], v->ops[i + 2]);
      if (v->ops[i + 3]) printf(" dash %g %g", v->ops[i + 3], v->ops[i + 4]);
      putchar('\n');
      i += 6; lo[0] = lo[1] = 1e300; hi[0] = hi[1] = -1e300;
    }
  }
  for (int j = 0; j < v->nk; j++) u_print(v->kids[j], x, y, depth + 1);
}
static tl_n *u_find(tl_n *e, const char *id) {
  if (!e->tag) return 0;
  if (e->id && !strcmp(e->id, id)) return e;
  for (int j = 0; j < e->nk; j++) { tl_n *r = u_find(e->kids[j], id); if (r) return r; }
  return 0;
}
// The picture at (x, y) on the page, and the point in its box.
static tl_n *u_picture(tl_n *e, double dx, double dy, double x, double y, double *bx, double *by) {
  if (!e->tag || e->c.display == TL_NONE) return 0;
  double ex = dx + e->x, ey = dy + e->y;
  if (tl_pic(e)) { if (x >= ex && x < ex + e->w && y >= ey && y < ey + e->h) { *bx = x - ex; *by = y - ey; return e; } return 0; }
  for (int j = 0; j < e->nk; j++) { tl_n *r = u_picture(e->kids[j], ex, ey, x, y, bx, by); if (r) return r; }
  return 0;
}
// Every view that listens for frames gets one, s seconds after the last.
static void u_frame(uv *v, double s) {
  int ne = v->ne, nk = v->nk;
  for (int j = 0; j < ne; j++) if (!strcmp(v->ev[j], "frame")) ters_page_event(v->eh[j], "", 0, "", 0, 0, 0, s);
  for (int j = 0; j < nk && j < v->nk; j++) u_frame(v->kids[j], s);
}
static void u_show(uv *root) { printf("page %g %g bg %08X%s", u_pw, u_ph, (unsigned)u_pbg, u_scrolled ? "" : "\n"); if (u_scrolled) printf(" scrolled %g\n", u_scrolled); u_print(root, 0, 0, 0); fputs("\x1e\n", stdout); }
// The person is asked (L236b), and answers later with permission:yes.
// Told a file was offered (L271c), it has nothing to hand it to: yes.
static int u_ask(void *c, const char *what, size_t n) { (void)c; printf("ask %.*s\n", (int)n, what); return n >= 8 && !memcmp(what, "offered:", 8) ? 1 : -1; }
#ifdef TERS_BLOCK
// Its sound (C217): a recording is the file at its address, at 48000 a
// second; play:N:FRAMES plays sound n on a thread of its own, as a
// screen's audio thread would, the microphone a sine at 441 Hz of 0.5.
static double u_sound(void *c, int n, int on, int mic, const char *a, size_t an) {
  (void)c;
  printf("sound %d %s %s\n", n, on ? "on" : "off", mic ? "microphone" : a ? a : "no input");
  if (!on || mic || !a) return 48000;
  char *path = tl_dup(a, an); FILE *f = fopen(path, "rb"); free(path);
  if (!f) { ters_sound_say(n, "no such recording"); return 0; }
  unsigned char *b = 0; size_t len = 0, got; unsigned char chunk[4096];
  while ((got = fread(chunk, 1, sizeof chunk, f)) > 0) { b = realloc(b, len + got); memcpy(b + len, chunk, got); len += got; }
  fclose(f);
  int ok = ters_sound_recording(n, b, len, 48000);
  free(b);
  return ok ? 48000 : 0;
}
typedef struct { int n, frames; float *out, *out2; } u_playing;
static void *u_play(void *x) {
  u_playing *p = x;
  float in[100];
  for (int at = 0; at < p->frames; at += 100) {
    int k = p->frames - at < 100 ? p->frames - at : 100;
    for (int i = 0; i < k; i++) in[i] = (float)(0.5 * sin(2 * 3.141592653589793 * 441 * (at + i) / 48000.0));
    ters_sound_play_stereo(p->n, in, 0, p->out + at, p->out2 + at, k);
  }
  return 0;
}
#endif
int main(int argc, char **argv) {
  static ters_ui ui = { 0, u_box, u_text, u_set_text, u_set_value, u_append, u_clear, u_listen, u_gone, u_place, u_paint, u_font, u_measure, u_page, u_draw, u_clip, u_scroll, u_sides, u_outline, u_ask,
#ifdef TERS_BLOCK
    u_sound,
#else
    0,
#endif
    u_focus, u_reveal, u_hint, u_gpu
  };
  double width = 360, height = 0; int dark = 0, a = 1;
  for (; a < argc; a++) {
    if (!strncmp(argv[a], "width:", 6)) width = atof(argv[a] + 6);
    else if (!strncmp(argv[a], "height:", 7)) height = atof(argv[a] + 7);
    else if (!strcmp(argv[a], "dark")) dark = 1;
    else break;
  }
  // The clock animations run on is the test's: frames:N:MS moves it.
  tl_fake = 0;
  u_wh = height;
  uv *root = ters_ui_start(&ui, width, height, dark);
  if (!root) return 1;
  u_show(root);
  for (; a < argc; a++) {
    char *s = tl_dup(argv[a], strlen(argv[a])), *id = strchr(s, ':'), *more;
    if (!id) return 2;
    *id++ = 0;
    if ((more = strchr(id, ':'))) *more++ = 0;
    if (!strcmp(s, "held")) {
      // held:ctrl+shift, the keys held from here on (C312); held: none.
      int m = 0;
      for (char *w = strtok(id, "+"); w; w = strtok(0, "+")) m |= !strcmp(w, "ctrl") ? 1 : !strcmp(w, "shift") ? 2 : !strcmp(w, "alt") ? 4 : !strcmp(w, "meta") ? 8 : 0;
      ters_page_held(m);
      free(s);
      continue;
    }
    if (!strcmp(s, "frames")) {
      // frames:N:MS, N frames MS apart on the test's clock.
      int n = atoi(id); double ms = more ? atof(more) : 16;
      for (int k = 0; k < n; k++) { tl_fake += ms; u_frame(root, ms / 1000); ters_page_frame(); }
      free(s);
      u_show(root);
      continue;
    }
#ifdef TERS_BLOCK
    if (!strcmp(s, "latency")) {
      // latency:S, the platform's sound latency in seconds, as a screen
      // measures it (C260b).
      ters_page_sound_latency(atof(id));
      free(s);
      u_show(root);
      continue;
    }
    if (!strcmp(s, "play") && more) {
      // play:N:FRAMES: what sound n plays, its first samples and loudness.
      u_playing p = { atoi(id), atoi(more), 0, 0 };
      p.out = calloc((size_t)p.frames + 1, sizeof *p.out);
      p.out2 = calloc((size_t)p.frames + 1, sizeof *p.out2);
      pthread_t t; pthread_create(&t, 0, u_play, &p); pthread_join(t, 0);
      double sq = 0; for (int i = 0; i < p.frames; i++) sq += (double)p.out[i] * p.out[i];
      printf("played %d:", p.n);
      for (int i = 128; i < 128 + 4 && i < p.frames; i++) printf(" %.6f", p.out[i]);
      printf(" rms %.6f\n", p.frames ? sqrt(sq / p.frames) : 0);
      // In stereo, the right too (C269).
      if (ters_sound_stereo(p.n)) { printf("right %d:", p.n); for (int i = 128; i < 128 + 4 && i < p.frames; i++) printf(" %.6f", p.out2[i]); printf("\n"); }
      double hi, ho, hb; if (ters_sound_heard(p.n, &hi, &ho, &hb)) printf("heard %d: in %.4f out %.4f changed %.4f\n", p.n, hi, ho, hb);
      free(p.out); free(p.out2); free(s);
      u_show(root);
      continue;
    }
#endif
    if (!strcmp(s, "chosen")) {
      // chosen:PATH: the person chose the file at PATH for what was asked
      // (L271c), and said yes.
      ters_page_chosen(argv[a] + 7);
      ters_page_permission(1);
      free(s);
      u_show(root);
      continue;
    }
    if (!strcmp(s, "permission")) {
      // permission:yes (or no): the person's answer to what was asked.
      ters_page_permission(!strcmp(id, "yes"));
      free(s);
      u_show(root);
      continue;
    }
    if (!strcmp(s, "pointer") && more) {
      double px = atof(more), py = strchr(more, ',') ? atof(strchr(more, ',') + 1) : 0;
      int kind = !strcmp(id, "down") ? 0 : !strcmp(id, "move") ? 1 : !strcmp(id, "up") ? 2 : 3;
      tl_n *pic = u_picture(tl_root, 0, 0, px, py, &px, &py);
      if (!pic) { fprintf(stderr, "no picture at %s\n", more); return 2; }
      ters_ui_pointer(pic->view, kind, px, py);
      free(s);
      u_show(root);
      continue;
    }
    // hover:ID, the pointer over the box with that id (hover:- over none).
    if (!strcmp(s, "hover")) {
      tl_n *h = strcmp(id, "-") ? u_find(tl_root, id) : 0;
      if (!h && strcmp(id, "-")) { fprintf(stderr, "no element with id %s\n", id); return 2; }
      ters_ui_hover(h ? h->view : 0);
      free(s);
      u_show(root);
      continue;
    }
    tl_n *e = u_find(tl_root, id);
    if (!e) { fprintf(stderr, "no element with id %s\n", id); return 2; }
    uv *v = e->view;
    int ne = v->ne, *hs = malloc(sizeof *hs * (size_t)(ne + 1)), m = 0;
    for (int j = 0; j < ne; j++) if (!strcmp(v->ev[j], s)) hs[m++] = v->eh[j];
    // pointerdown:ID:X,Y (pointermove …): at X, Y from the box's top left.
    int at = !strncmp(s, "pointer", 7) && more;
    double px = at ? atof(more) : 0, py = at && strchr(more, ',') ? atof(strchr(more, ',') + 1) : 0;
    const char *value = !strcmp(s, "input") && more ? more : "", *key = strcmp(s, "input") && more && !at ? more : "";
    for (int j = 0; j < m; j++) ters_page_event(hs[j], value, strlen(value), key, strlen(key), px, py, 0);
    free(hs); free(s);
    u_show(root);
  }
  fflush(stdout);
  return 0;
}
`;
