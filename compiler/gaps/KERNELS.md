# The kernels-* programs

Five kernels of [the Computer Language Benchmarks Game](https://benchmarksgame-team.pages.debian.net/benchmarksgame/),
written in Ters, to time against the C and Blood versions in
[blood-benchmarks](https://github.com/anomalyco/blood-benchmarks). The
results and what they show are in GAPS.md, "Blood's kernels (2026-12-28)".

| program | what it computes |
|---|---|
| `kernels-nbody` | the sun and four planets pulling each other, n steps |
| `kernels-nbody-map` | the same as a map over the bodies, each pulled by all of them, so each pair is worked out twice |
| `kernels-spectral-norm` | the largest singular value of an infinite matrix, from its first n rows and columns |
| `kernels-fannkuch` | the most flips any order of n pancakes needs |
| `kernels-fannkuch-calls` | the same as three functions that end by calling each other (it crashed natively at 10 until I5000) |
| `kernels-mandelbrot` | the Mandelbrot set n pixels wide, as a PBM file |
| `kernels-binary-trees` | many full binary trees, made and counted |

    node ters/cli/ters.ts native compiler/gaps/kernels-nbody -o nbody && ./nbody 5000000
    BLOOD_BENCHMARKS=<a clone of blood-benchmarks> node compiler/gaps/bench-kernels.ts

The last one times C, Blood and Ters on one core, and Blood and Ters on
four. Blood's programs use one core as published. `blood-parallel.ts`
changes four of them to share their work: the idea of timing such versions,
and how each is cut, are from Astra's comparison of the two languages
(2026-12-29).

Credits: the kernels, their constants and their output are the Benchmarks
Game's (n-body after Mark C. Lewis, fannkuch after Kenneth R. Anderson and
Duane Rettig, spectral-norm after a problem of Lloyd N. Trefethen's,
binary-trees after Hans Boehm's GCBench). The Ters programs are ours; no
code is copied from the C or Blood versions, and fannkuch goes through the
orders in the order they do, which its checksum needs. Blood is by Anomaly
(MIT).
