// Blood's kernels made to share their work among threads, so that both
// languages can be timed on the same cores (bench-kernels.ts). As published
// they use one. Blood shares work where the program asks: here a slice is
// cut into chunks and each is filled by a job of the pool (std.tasks'
// PoolTasks and par_for_chunks_mut), BLOOD_THREADS of them at a time.
//
// The idea of such versions, and how each kernel is cut, are from Astra's
// comparison of Ters and Blood (2026-12-29), which Ersagun shared; the
// kernels they change are Anomaly's (MIT, blood-benchmarks). nbody has none:
// each step needs the one before.

// What to find in a kernel's main.blood, each once, and what to put there.
type Edit = [string, string];
const pool = "provide { std.sys.SystemEnv", shared: Edit = [pool, "provide { std.tasks.PoolTasks, std.sys.SystemEnv"];

// 16 rows of the matrix a job, each summed in the same order.
const rows = (to: string, entry: string): Edit => [
  `    for i: u64 in 0..n {
        let sum: f64 = 0.0
        for j: u64 in 0..n {
            sum += ${entry} * u[j]
        }
        ${to}[i] = sum
    }`,
  `    std.tasks.par_for_chunks_mut(mut ${to}[0..n], 16, |at: u64, mut out: [f64]| -> () {
        for k in 0..out.len() {
            let i = at * 16 + k
            let sum: f64 = 0.0
            for j: u64 in 0..n {
                sum += ${entry} * u[j]
            }
            out[k] = sum
        }
    })`,
];
const needs = (head: string): Edit => [`${head} {`, `${head} needs { std.tasks.Tasks } {`];

export const parallel: Record<string, Edit[]> = {
  "spectral-norm": [
    shared, rows("au", "eval_a(i, j)"), rows("atu", "eval_a(j, i)"),
    needs("fn eval_a_times_u(n: u64, u: [f64], mut au: [f64])"), needs("fn eval_at_times_u(n: u64, u: [f64], mut atu: [f64])"),
    needs("fn eval_ata_times_u(n: u64, u: [f64], mut atau: [f64], mut tmp: [f64])"),
  ],
  // The orders that end in one item are a job, as in kernels-fannkuch: the
  // k-th job starts from the items turned round by k, and stops before the
  // last item moves. (n − 1)! is even from 3 on, so the signs are the same.
  "fannkuch-redux": [
    shared,
    ["fn fannkuch(n: u64) -> Outcome needs", "fn fannkuch(n: u64, turned: u64, stop: u64) -> Outcome needs"],
    ["        perm1[i] = i\n", "        perm1[i] = (i + turned) % n\n"],
    ["            if r == n {\n", "            if r == stop {\n"],
    ["pub fn main() -> u8 {", `fn job(n: u64, k: u64) -> Outcome {
    provide { std.mem.Arena } { fannkuch(n, k, n - 1) }
}

fn all_jobs(n: u64) -> Outcome needs { std.tasks.Tasks, std.mem.Arena } {
    if n < 3 { return fannkuch(n, 0, n) }
    let done = std.slice.new<Outcome>(n, Outcome { checksum: 0, max_flips: 0 })
    std.tasks.par_for_chunks_mut(mut done, 1, |k: u64, mut out: [Outcome]| -> () { out[0] = job(n, k) })
    let checksum: i64 = 0
    let max_flips: i64 = 0
    for k in 0..n {
        checksum += done[k].checksum
        if done[k].max_flips > max_flips { max_flips = done[k].max_flips }
    }
    Outcome { checksum, max_flips }
}

pub fn main() -> u8 {`],
    ["let res = fannkuch(n)", "let res = all_jobs(n)"],
  ],
  // A row of the picture a job, written in place.
  "mandelbrot": [
    shared,
    ["        for y: u64 in 0..n {\n", `        if row_bytes == 0 { return 2 }
        out.resize(header.len() + row_bytes * n, 0u8)
        let picture = out.slice_mut(header.len(), header.len() + row_bytes * n)
        std.tasks.par_for_chunks_mut(mut picture, row_bytes, |y: u64, mut row: [u8]| -> () {
`],
    ["                if bit_num == 8 {\n                    out.push_byte(byte_acc.to_u8())", "                if bit_num == 8 {\n                    row[x >> 3] = byte_acc.to_u8()"],
    ["tail_shift\n                    out.push_byte(byte_acc.to_u8())", "tail_shift\n                    row[x >> 3] = byte_acc.to_u8()"],
    ["                }\n            }\n        }\n\n        try", "                }\n            }\n        })\n\n        try"],
  ],
  // The trees of one depth in up to 64 equal parts: both are powers of two.
  "binary-trees": [
    ["provide { std.sys.SystemEnv, std.sys.SystemStdio }", "provide { std.tasks.PoolTasks, std.sys.SystemEnv, std.sys.SystemStdio, std.mem.Arena }"],
    [`            for _i: u64 in 0..iterations {
                check += item_check(bottom_up_tree(depth))
            }`, `            let parts = if iterations < 64 { iterations } else { 64u64 }
            let counts = std.slice.new<u64>(parts, 0)
            let d = depth
            std.tasks.par_for_chunks_mut(mut counts, 1, |_k: u64, mut out: [u64]| -> () {
                let count: u64 = 0
                for _i: u64 in 0..(iterations / parts) {
                    count += item_check(bottom_up_tree(d))
                }
                out[0] = count
            })
            for k in 0..parts { check += counts[k] }`],
  ],
};

export function shareWork(kernel: string, source: string): string {
  for (const [find, put] of parallel[kernel]) {
    if (source.split(find).length !== 2) throw new Error(`${kernel}: found ${source.split(find).length - 1} times: ${find}`);
    source = source.replace(find, () => put);
  }
  return source;
}
