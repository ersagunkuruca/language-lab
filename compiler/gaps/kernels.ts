// The kernels-* programs (KERNELS.md): each one's size to time, a small
// size whose output is known, and the benchmark's own name for it. Used by
// bench-kernels.ts and test/kernels.test.ts.

export interface Kernel { program: string; theirs: string; n: number; small: number; out: string[]; file?: boolean }
export const kernels: Kernel[] = [
  { program: "nbody", theirs: "nbody", n: 5000000, small: 1000, out: ["-0.169075164", "-0.169087605"] },
  { program: "spectral-norm", theirs: "spectral-norm", n: 2500, small: 100, out: ["1.274219991"] },
  { program: "fannkuch", theirs: "fannkuch-redux", n: 10, small: 7, out: ["228", "Pfannkuchen(7) = 16"] },
  { program: "mandelbrot", theirs: "mandelbrot", n: 4000, small: 200, out: [], file: true },
  {
    program: "binary-trees", theirs: "binary-trees", n: 18, small: 4,
    out: ["stretch tree of depth 7\t check: 255", "64\t trees of depth 4\t check: 1984", "16\t trees of depth 6\t check: 2032", "long lived tree of depth 6\t check: 127"],
  },
];
