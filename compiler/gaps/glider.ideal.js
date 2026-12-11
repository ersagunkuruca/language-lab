// The glider benchmark (compiler/gaps/glider, GAPS.md game round 7, G29g)
// written by hand in JavaScript, as a game programmer would: the land a
// pair of Float32Arrays, the motes six arrays changed in place, the
// glider a few local numbers. Same arithmetic, in the same order, as the
// Ters program, so the lines agree.
//
// node glider.ideal.js [ticks]   (3600 when not given)

const ticks = Number(process.argv[2] ?? 3600);
const step = 0.016666666666666666, gravity = 9.81, drag = 0.0055, trim = -0.08, stallSpeed = 7;
const f32 = Math.fround;

// ---- The ground ----
const bump = (x, z, cx, cz, high, wide) => high * Math.exp(0 - ((x - cx) * (x - cx) + (z - cz) * (z - cz)) / (wide * wide));
const height = (x, z) =>
  bump(x, z, -380, 120, 120, 230) + bump(x, z, 260, 340, 150, 260) + bump(x, z, 420, -300, 95, 200) + bump(x, z, -120, -420, 70, 180)
  + bump(x, z, 40, 60, 45, 140) + bump(x, z, -600, -650, 160, 300) + 6 * Math.sin(x * 0.013) * Math.cos(z * 0.011) + 12;
const sunL = Math.sqrt(-0.55 * -0.55 + 0.2 * 0.2 + -0.62 * -0.62), sunK = 1 / sunL;
const sx = -0.55 * sunK, sy = 0.2 * sunK, sz = -0.62 * sunK;
const inShade = 0.38;
function lit(x, z) {
  const e = 4;
  const nx = height(x - e, z) - height(x + e, z), ny = 2 * e, nz = height(x, z - e) - height(x, z + e);
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
  let d;
  if (l > 0) { const k = 1 / l; d = nx * k * sx + ny * k * sy + nz * k * sz; } else d = nx * sx + ny * sy + nz * sz;
  return inShade + 0.8 * (d < 0 ? 0 : d);
}
function inSun(x, y, z) {
  for (let s = 0; s < 48; s++) { const d = 15 * (s + 1); if (height(x + sx * d, z + sz * d) > y + sy * d + 2) return 0; }
  return 1;
}
const cells = 128, side = cells + 1;
const level = new Float32Array(side * side), bright = new Float32Array(side * side);
for (let k = 0; k < side * side; k++) {
  const x = (k % side) * 15.625 - 1000, z = Math.floor(k / side) * 15.625 - 1000, y = height(x, z);
  level[k] = y;
  bright[k] = inShade + (lit(x, z) - inShade) * inSun(x, y, z);
}
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
function groundAt(x, z) {
  const u = (x + 1000) * 0.064, v = (z + 1000) * 0.064;
  const i = clamp(Math.floor(u), 0, cells - 1), j = clamp(Math.floor(v), 0, cells - 1);
  const a = clamp(u - i, 0, 1), b = clamp(v - j, 0, 1), k = j * side + i;
  const h = level[k], across = level[k + 1], far = level[k + side + 1], along = level[k + side];
  return a >= b ? h + (across - h) * a + (far - across) * b : h + (far - along) * a + (along - h) * b;
}

// ---- Thermals and motes ----
const tx = [90, 500, -320], tz = [-250, 250, -150], tl = [3.2, 2.4, 2];
function air(x, y, z) {
  let s = 0;
  for (let k = 0; k < 3; k++) { const dx = x - tx[k], dz = z - tz[k], e = (dx * dx + dz * dz) * 0.00020408163265306123; s += e < 1 && y < 280 ? tl[k] * (1 - e) : 0; }
  return s;
}
const motes = 240;
const which = new Int32Array(motes), seed = new Int32Array(motes);
const angle = new Float32Array(motes), rise = new Float32Array(motes), spin = new Float32Array(motes), out = new Float32Array(motes);
const moteRise = [f32(0.0546875), f32(0.0390625), f32(0.03125)];
const next = (s) => ((75 * (s + 1)) % 65537) - 1;
const spot = (s) => f32(f32(s) * f32(0.0000152587890625));
function fresh(m, w, s) {
  const a = next(s), b = next(a), c = next(b);
  which[m] = w; angle[m] = spot(a) * f32(6.28125); rise[m] = spot(b) * f32(8);
  spin[m] = f32(0.0078125) + f32(spot(c) * f32(0.0078125)); out[m] = f32(0.25) + f32(spot(c) * f32(0.75)); seed[m] = c;
}
function startMotes() {
  for (let i = 0; i < motes; i++) { fresh(i, i % 3, i * 211); rise[i] = spot(next(seed[i] + 7)) * f32(240); }
}
function risen() {
  for (let m = 0; m < motes; m++) {
    const up = f32(rise[m] + moteRise[which[m]]);
    if (up > 240) fresh(m, which[m], seed[m]); else { angle[m] = angle[m] + spin[m]; rise[m] = up; }
  }
}

// ---- The flight ----
const rings = [[0, 130, -400, 0], [150, 185, -100, 0.46], [350, 160, 100, 0.79], [650, 125, 420, 0.75]], pad = [700, 0, 780, 0.14];
let x, y, z, speed, heading, pitch, bank, down, passed, clock, ended;
const startGlider = () => { x = 0; y = 160; z = -700; speed = 14; heading = 0; pitch = trim; bank = 0; };
const roll = 1, lift = 0; // "d" held the whole flight
function through(r, x0, y0, z0, x1, y1, z1) {
  const nx = Math.sin(r[3]), nz = Math.cos(r[3]);
  const a = (x0 - r[0]) * nx + (y0 - r[1]) * 0 + (z0 - r[2]) * nz, b = (x1 - r[0]) * nx + (y1 - r[1]) * 0 + (z1 - r[2]) * nz;
  if (a * b > 0 || a === b) return false;
  const t = a / (a - b), dx = x0 + (x1 - x0) * t - r[0], dy = y0 + (y1 - y0) * t - r[1], dz = z0 + (z1 - z0) * t - r[2];
  return dx * dx + dy * dy + dz * dz < 14 * 14;
}
function onPad() {
  const dx = x - pad[0], dy = y - pad[1], dz = z - pad[2];
  const along = dx * Math.sin(pad[3]) + dy * 0 + dz * Math.cos(pad[3]), across = dx * Math.cos(pad[3]) + dy * 0 + dz * (0 - Math.sin(pad[3]));
  return Math.abs(along) < 40 && Math.abs(across) < 12;
}
function ticked() {
  if (ended > 0) return;
  if (down > 90) { startGlider(); down = 0; passed = 0; clock = 0; risen(); return; }
  if (down > 0) { down++; risen(); return; }
  if (y < groundAt(x, z) + 0.6) { if (passed === 4 && onPad() && speed < 16 && Math.abs(bank) < 0.3) ended = 1; else down = 1; return; }
  if (clock >= 14400) { ended = 2; return; }
  const x0 = x, y0 = y, z0 = z;
  bank = roll === 0 ? bank * (1 - 1.5 * step) : clamp(bank + roll * 1.3 * step, -0.9, 0.9);
  const aimed = lift === 0 ? pitch + (trim - pitch) * step : clamp(pitch + lift * 0.7 * step, -0.9, 0.6);
  const p = speed < stallSpeed ? aimed - 1.2 * step : aimed;
  const s = speed + (0 - gravity * Math.sin(pitch) - drag * speed * speed) * step;
  speed = s < 3 ? 3 : s;
  const t = gravity * Math.tan(bank) / speed;
  heading = heading + (Number.isFinite(t) ? t : 0) * step;
  pitch = p;
  const k = speed * step;
  x = x + Math.sin(heading) * Math.cos(pitch) * k; y = y + Math.sin(pitch) * k; z = z + Math.cos(heading) * Math.cos(pitch) * k;
  y = y + air(x, y, z) * 1 * step;
  if (passed < 4 && through(rings[passed], x0, y0, z0, x, y, z)) passed++;
  clock++;
  risen();
}

let landSum = 0;
for (let k = 0; k < side * side; k++) landSum += bright[k];
console.log(`land ${landSum.toFixed(6)}`);
startGlider(); down = 0; passed = 0; clock = 0; ended = 0; startMotes();
const log = [];
for (let tick = 0; ; tick++) {
  if (tick > 0 && tick % 600 === 0) {
    let r = 0;
    for (let m = 0; m < motes; m++) r += rise[m];
    log.push(`tick ${tick}: at ${x.toFixed(6)} ${y.toFixed(6)} ${z.toFixed(6)}, rings ${passed}, down ${down}, motes ${r.toFixed(6)}`);
  }
  if (tick === ticks) break;
  ticked();
}
console.log(log.join("\n"));
