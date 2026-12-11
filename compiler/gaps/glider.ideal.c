// The glider benchmark (compiler/gaps/glider, GAPS.md game round 7, G29g)
// written by hand in C, as glider.ideal.js is: the land two float arrays,
// the motes six arrays changed in place, the glider a few doubles. Same
// arithmetic, in the same order, as the Ters program, so the lines agree.
//
// cc -O2 -ffp-contract=off glider.ideal.c -o glider -lm && ./glider [ticks]
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

static const double step = 0.016666666666666666, gravity = 9.81, drag = 0.0055, trim = -0.08, stall_speed = 7;
static double bump(double x, double z, double cx, double cz, double high, double wide) {
  return high * exp(0 - ((x - cx) * (x - cx) + (z - cz) * (z - cz)) / (wide * wide));
}
static double height(double x, double z) {
  return bump(x, z, -380, 120, 120, 230) + bump(x, z, 260, 340, 150, 260) + bump(x, z, 420, -300, 95, 200) + bump(x, z, -120, -420, 70, 180)
    + bump(x, z, 40, 60, 45, 140) + bump(x, z, -600, -650, 160, 300) + 6 * sin(x * 0.013) * cos(z * 0.011) + 12;
}
static double sx, sy, sz;
static const double in_shade = 0.38;
static double lit(double x, double z) {
  const double e = 4;
  double nx = height(x - e, z) - height(x + e, z), ny = 2 * e, nz = height(x, z - e) - height(x, z + e);
  double l = sqrt(nx * nx + ny * ny + nz * nz), d;
  if (l > 0) { double k = 1 / l; d = nx * k * sx + ny * k * sy + nz * k * sz; } else d = nx * sx + ny * sy + nz * sz;
  return in_shade + 0.8 * (d < 0 ? 0 : d);
}
static double in_sun(double x, double y, double z) {
  for (int s = 0; s < 48; s++) { double d = 15 * (double)(s + 1); if (height(x + sx * d, z + sz * d) > y + sy * d + 2) return 0; }
  return 1;
}
#define CELLS 128
#define SIDE (CELLS + 1)
static float level[SIDE * SIDE], bright[SIDE * SIDE];
static double clampd(double v, double lo, double hi) { return v < lo ? lo : v > hi ? hi : v; }
static long clampl(long v, long lo, long hi) { return v < lo ? lo : v > hi ? hi : v; }
static double ground_at(double x, double z) {
  double u = (x + 1000) * 0.064, v = (z + 1000) * 0.064;
  long i = clampl((long)floor(u), 0, CELLS - 1), j = clampl((long)floor(v), 0, CELLS - 1);
  double a = clampd(u - (double)i, 0, 1), b = clampd(v - (double)j, 0, 1);
  long k = j * SIDE + i;
  double h = level[k], across = level[k + 1], far = level[k + SIDE + 1], along = level[k + SIDE];
  return a >= b ? h + (across - h) * a + (far - across) * b : h + (far - along) * a + (along - h) * b;
}

static const double tx[3] = {90, 500, -320}, tz[3] = {-250, 250, -150}, tl[3] = {3.2, 2.4, 2};
static double air(double x, double y, double z) {
  double s = 0;
  for (int k = 0; k < 3; k++) { double dx = x - tx[k], dz = z - tz[k], e = (dx * dx + dz * dz) * 0.00020408163265306123; s += e < 1 && y < 280 ? tl[k] * (1 - e) : 0; }
  return s;
}
#define MOTES 240
static int which[MOTES], seed[MOTES];
static float angle[MOTES], rise[MOTES], spin[MOTES], out[MOTES];
static const float mote_rise[3] = {0.0546875f, 0.0390625f, 0.03125f};
static int next_seed(int s) { return (75 * (s + 1)) % 65537 - 1; }
static float spot(int s) { return (float)s * 0.0000152587890625f; }
static void fresh(int m, int w, int s) {
  int a = next_seed(s), b = next_seed(a), c = next_seed(b);
  which[m] = w; angle[m] = spot(a) * 6.28125f; rise[m] = spot(b) * 8.0f;
  spin[m] = 0.0078125f + spot(c) * 0.0078125f; out[m] = 0.25f + spot(c) * 0.75f; seed[m] = c;
}
static void risen(void) {
  for (int m = 0; m < MOTES; m++) {
    float up = rise[m] + mote_rise[which[m]];
    if (up > 240.0f) fresh(m, which[m], seed[m]); else { angle[m] = angle[m] + spin[m]; rise[m] = up; }
  }
}

static const double rings[4][4] = {{0, 130, -400, 0}, {150, 185, -100, 0.46}, {350, 160, 100, 0.79}, {650, 125, 420, 0.75}}, pad[4] = {700, 0, 780, 0.14};
static double x, y, z, speed, heading, pitch, bank;
static int down, passed, clock_, ended;
static void start_glider(void) { x = 0; y = 160; z = -700; speed = 14; heading = 0; pitch = trim; bank = 0; }
static const double roll = 1, lift = 0;  // "d" held the whole flight
static int through(const double *r, double x0, double y0, double z0, double x1, double y1, double z1) {
  double nx = sin(r[3]), nz = cos(r[3]);
  double a = (x0 - r[0]) * nx + (y0 - r[1]) * 0 + (z0 - r[2]) * nz, b = (x1 - r[0]) * nx + (y1 - r[1]) * 0 + (z1 - r[2]) * nz;
  if (a * b > 0 || a == b) return 0;
  double t = a / (a - b), dx = x0 + (x1 - x0) * t - r[0], dy = y0 + (y1 - y0) * t - r[1], dz = z0 + (z1 - z0) * t - r[2];
  return dx * dx + dy * dy + dz * dz < 14 * 14;
}
static int on_pad(void) {
  double dx = x - pad[0], dy = y - pad[1], dz = z - pad[2];
  double along = dx * sin(pad[3]) + dy * 0 + dz * cos(pad[3]), across = dx * cos(pad[3]) + dy * 0 + dz * (0 - sin(pad[3]));
  return fabs(along) < 40 && fabs(across) < 12;
}
static void ticked(void) {
  if (ended > 0) return;
  if (down > 90) { start_glider(); down = 0; passed = 0; clock_ = 0; risen(); return; }
  if (down > 0) { down++; risen(); return; }
  if (y < ground_at(x, z) + 0.6) { if (passed == 4 && on_pad() && speed < 16 && fabs(bank) < 0.3) ended = 1; else down = 1; return; }
  if (clock_ >= 14400) { ended = 2; return; }
  double x0 = x, y0 = y, z0 = z;
  bank = roll == 0 ? bank * (1 - 1.5 * step) : clampd(bank + roll * 1.3 * step, -0.9, 0.9);
  double aimed = lift == 0 ? pitch + (trim - pitch) * step : clampd(pitch + lift * 0.7 * step, -0.9, 0.6);
  double p = speed < stall_speed ? aimed - 1.2 * step : aimed;
  double s = speed + (0 - gravity * sin(pitch) - drag * speed * speed) * step;
  speed = s < 3 ? 3 : s;
  double t = gravity * tan(bank) / speed;
  heading = heading + (isfinite(t) ? t : 0) * step;
  pitch = p;
  double k = speed * step;
  x = x + sin(heading) * cos(pitch) * k; y = y + sin(pitch) * k; z = z + cos(heading) * cos(pitch) * k;
  y = y + air(x, y, z) * 1 * step;
  if (passed < 4 && through(rings[passed], x0, y0, z0, x, y, z)) passed++;
  clock_++;
  risen();
}

// %.6f rounds a tie to even; Ters's show decimals rounds it away from 0.
static double six(double v) { return copysign(floor(fabs(v) * 1e6 + 0.5) / 1e6, v); }

int main(int argc, char **argv) {
  long ticks = argc > 1 ? atol(argv[1]) : 3600;
  double sl = sqrt(-0.55 * -0.55 + 0.2 * 0.2 + -0.62 * -0.62), sk = 1 / sl;
  sx = -0.55 * sk; sy = 0.2 * sk; sz = -0.62 * sk;
  for (long k = 0; k < SIDE * SIDE; k++) {
    double gx = (double)(k % SIDE) * 15.625 - 1000, gz = (double)(k / SIDE) * 15.625 - 1000, gy = height(gx, gz);
    level[k] = (float)gy;
    bright[k] = (float)(in_shade + (lit(gx, gz) - in_shade) * in_sun(gx, gy, gz));
  }
  double land = 0;
  for (long k = 0; k < SIDE * SIDE; k++) land += bright[k];
  printf("land %.6f\n", six(land));
  start_glider(); down = 0; passed = 0; clock_ = 0; ended = 0;
  for (int i = 0; i < MOTES; i++) { fresh(i, i % 3, i * 211); rise[i] = spot(next_seed(seed[i] + 7)) * 240.0f; }
  int logged = 0;
  for (long tick = 0;; tick++) {
    if (tick > 0 && tick % 600 == 0) {
      logged++;
      double r = 0;
      for (int m = 0; m < MOTES; m++) r += rise[m];
      printf("tick %ld: at %.6f %.6f %.6f, rings %d, down %d, motes %.6f\n", tick, six(x), six(y), six(z), passed, down, six(r));
    }
    if (tick == ticks) break;
    ticked();
  }
  if (!logged) printf("\n");  // the log printed as one text, empty or not
  return 0;
}
