// distances (GAPS.md round 28) written by hand for WebGPU: the Levenshtein
// distance of every pair of texts at once, one workgroup a pair, each
// pair's table worked out an anti-diagonal at a time (the wavefront of
// Wozniak, 1997): every cell on a skew line depends only on the two lines
// before it, so the workgroup's 256 invocations share a line's cells and
// meet at a barrier before the next. The three lines live in workgroup
// memory, so the table never leaves the chip; what comes back is one sum.
//
// The texts go over as one array of character codes (one u32 each), with
// a start and a length per text, and the pairs as two indices each, after
// their count. A text may be up to 1,300 characters (three lines of 1,301
// u32s fit in the 16 KB of workgroup memory every WebGPU device has).
//
// gpuDistances(device, texts) gives { sum, ms }: ms from the submit to the
// sum being back on the CPU.

const LONGEST = 1300, LINE = LONGEST + 1, SIZE = 256;

export const wgsl = /* wgsl */ `
@group(0) @binding(0) var<storage, read> codes: array<u32>;
@group(0) @binding(1) var<storage, read> spans: array<vec2u>;   // start, length
@group(0) @binding(2) var<storage, read> pairs: array<vec2u>;   // the count, then the pairs
@group(0) @binding(3) var<storage, read_write> total: atomic<u32>;
var<workgroup> lines: array<u32, ${3 * LINE}>;                   // diagonals d-2, d-1, d

@compute @workgroup_size(${SIZE})
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) me: u32, @builtin(num_workgroups) nw: vec3u) {
  let p = wg.x + wg.y * nw.x;
  if (p >= pairs[0].x) { return; }                                 // the same for the whole workgroup
  var a = spans[pairs[p + 1u].x];
  var b = spans[pairs[p + 1u].y];
  if (a.y > b.y) { let t = a; a = b; b = t; }                     // a across (j), b down (i)
  let m = a.y; let n = b.y;
  // Cell (i, j) is on diagonal d = i + j, at index i of its line.
  var d2 = 0u; var d1 = 1u; var d0 = 2u;
  if (me == 0u) { lines[d1 * ${LINE}u] = 0u; }
  workgroupBarrier();
  for (var d = 1u; d <= m + n; d++) {
    let lo = select(0u, d - m, d > m);
    let hi = min(d, n);
    for (var i = lo + me; i <= hi; i += ${SIZE}u) {
      let j = d - i;
      var v: u32;
      if (i == 0u) { v = d; }
      else if (j == 0u) { v = d; }
      else {
        let up = lines[d1 * ${LINE}u + i - 1u] + 1u;
        let left = lines[d1 * ${LINE}u + i] + 1u;
        let diag = lines[d2 * ${LINE}u + i - 1u] + select(1u, 0u, codes[a.x + j - 1u] == codes[b.x + i - 1u]);
        v = min(min(up, left), diag);
      }
      lines[d0 * ${LINE}u + i] = v;
    }
    workgroupBarrier();
    let t = d2; d2 = d1; d1 = d0; d0 = t;
  }
  if (me == 0u) { atomicAdd(&total, lines[d1 * ${LINE}u + n]); }
}`;

export async function gpuDistances(device, texts) {
  for (const t of texts) if (t.length > LONGEST) throw new Error(`a text longer than ${LONGEST} characters`);
  const codes = new Uint32Array(Math.max(1, texts.reduce((s, t) => s + t.length, 0)));
  const spans = new Uint32Array(2 * texts.length);
  let at = 0;
  texts.forEach((t, k) => { spans[2 * k] = at; spans[2 * k + 1] = t.length; for (let c = 0; c < t.length; c++) codes[at++] = t.charCodeAt(c); });
  const n = texts.length * (texts.length - 1) / 2;
  const pairs = new Uint32Array(2 + 2 * n);
  pairs[0] = n;
  let q = 2;
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) { pairs[q++] = i; pairs[q++] = j; }
  const buffer = (data, usage) => {
    const b = device.createBuffer({ size: Math.max(16, data.byteLength), usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const S = GPUBufferUsage.STORAGE;
  const bufs = [buffer(codes, S), buffer(spans, S), buffer(pairs, S), buffer(new Uint32Array(4), S | GPUBufferUsage.COPY_SRC)];
  const back = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code: wgsl }), entryPoint: "main" } });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: bufs.map((b, k) => ({ binding: k, resource: { buffer: b } })) });
  const t0 = performance.now();
  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pipeline); pass.setBindGroup(0, group);
  const x = Math.max(1, Math.min(n, 65535));
  pass.dispatchWorkgroups(x, Math.max(1, Math.ceil(n / x)));
  pass.end();
  enc.copyBufferToBuffer(bufs[3], 0, back, 0, 16);
  device.queue.submit([enc.finish()]);
  await back.mapAsync(GPUMapMode.READ);
  const sum = new Uint32Array(back.getMappedRange())[0];
  const ms = performance.now() - t0;
  back.unmap();
  for (const b of [...bufs, back]) b.destroy();
  return { sum, ms };
}
