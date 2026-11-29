// The rain of compiler/gaps/rain (rain-page as it was with its drops and
// three lamps, GAPS.md game round 6) written by hand for WebGPU in the
// browser, as someone who knows WebGPU would: the drops live in two
// buffers on the GPU and never leave it. A tick is one compute dispatch
// from one into the other; a frame is one pass with two draws, the glass
// with its lamps' glow and every drop a small square, read from the
// buffer the last tick wrote. What crosses to the GPU each frame is one
// uniform buffer: the hand, how close the look is, and the three lamps.
// Nothing comes back.
//
// The slide is the program's: each product in it is by a power of two, so
// a fused multiply-add rounds as the two steps do. After the same ticks
// the picture is the Ters page's, pixel for pixel (checked on SwiftShader,
// 2026-11-29).
//
// startRain(canvas, drops) runs it on a canvas of 640 × 480 and gives
// `stop`, `wipe(on, x, y)` and `closer()`. compiler/gaps/bench-rain.ts
// measures it beside the page.

const STEP = 1 / 60, f = Math.fround;
const nextSeed = (s) => (75 * (s + 1)) % 65537 - 1;
const spot = (s) => f(f(s) * f(0.0000152587890625));

// A drop where rain strikes: x, y, speed, size as Float32s, then its seed.
function fresh(s, floats, ints, i) {
  const a = nextSeed(s), b = nextSeed(a), c = nextSeed(b), d = nextSeed(c);
  floats[i] = spot(a);
  floats[i + 1] = f(1 + f(spot(b) * 0.125));
  floats[i + 2] = 0;
  floats[i + 3] = f(f(Math.min(spot(c), spot(d)) * 0.0078125) + 0.0009765625);
  ints[i + 4] = d;
}

const SLIDE = /* wgsl */ `
struct Drop { x: f32, y: f32, speed: f32, size: f32, seed: i32 }
struct Hand { on: u32, x: f32, y: f32, n: u32 }
@group(0) @binding(0) var<storage, read> was: array<Drop>;
@group(0) @binding(1) var<storage, read_write> now: array<Drop>;
@group(0) @binding(2) var<uniform> hand: Hand;
fn next(s: i32) -> i32 { return (75 * (s + 1)) % 65537 - 1; }
fn spot(s: i32) -> f32 { return f32(s) * 0.0000152587890625; }
@compute @workgroup_size(64) fn slide(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= hand.n) { return; }
  let d = was[i];
  let s = next(d.seed);
  let speed = min(d.speed + d.size * 0.0078125, 0.00390625);
  let y = d.y - speed;
  if ((hand.on == 1u && abs(d.x - hand.x) < 0.0625 && abs(d.y - hand.y) < 0.0625) || y < 0.0) {
    let a = next(s); let b = next(a); let c = next(b); let e = next(c);
    now[i] = Drop(spot(a), 1.0 + spot(b) * 0.125, 0.0, min(spot(c), spot(e)) * 0.0078125 + 0.0009765625, e);
    return;
  }
  var x = d.x + (spot(s) - 0.5) * 0.0009765625;
  if (x < 0.0) { x = x + 1.0; } else if (x >= 1.0) { x = x - 1.0; }
  now[i] = Drop(x, y, speed, d.size, s);
}`;

const DRAW = /* wgsl */ `
struct Lamp { along: f32, high: f32, warmth: f32, pad: f32 }
struct Look { z: f32, pad0: f32, pad1: f32, pad2: f32, lamps: array<Lamp, 3> }
@group(0) @binding(0) var<uniform> look: Look;
const CORNERS = array<vec2f, 6>(vec2f(0, 0), vec2f(1, 0), vec2f(1, 1), vec2f(0, 0), vec2f(1, 1), vec2f(0, 1));
struct Out { @builtin(position) at: vec4f, @location(0) c: vec2f }
@vertex fn glass(@builtin(vertex_index) v: u32) -> Out {
  let c = CORNERS[v];
  return Out(vec4f(c * 2.0 - 1.0, 0.5, 1.0), 0.5 + (c - 0.5) / look.z);
}
@fragment fn glassColour(@location(0) c: vec2f) -> @location(0) vec4f {
  var glow = 0.0;
  for (var i = 0; i < 3; i++) {
    let l = look.lamps[i];
    let d = c - vec2f(l.along, l.high);
    glow += l.warmth / (1.0 + 30.0 * dot(d, d));
  }
  return vec4f(0.03 + glow, 0.07 + 0.04 * c.y + 0.75 * glow, 0.05 + 0.3 * glow, 1.0);
}
@vertex fn drop(@builtin(vertex_index) v: u32, @location(0) at: vec2f, @location(1) size: f32) -> Out {
  let c = CORNERS[v] * 2.0 - 1.0;
  let r = size * 2.0 * look.z;
  return Out(vec4f((at.x - 0.5) * 2.0 * look.z + c.x * r, (at.y - 0.5) * 2.0 * look.z + c.y * r * (640.0 / 480.0), 0.5, 1.0), c);
}
@fragment fn dropColour(@location(0) c: vec2f) -> @location(0) vec4f {
  let shine = clamp(0.5 - 0.35 * (c.x - c.y), 0.0, 1.0);
  let a = clamp((0.7 - 0.7 * dot(c, c)) * (0.35 + 0.65 * shine), 0.0, 0.7);
  return vec4f(0.5 + 0.5 * shine, 0.62 + 0.38 * shine, 0.66 + 0.34 * shine, a);
}`;

export async function startRain(canvas, n) {
  const adapter = await navigator.gpu.requestAdapter(), dev = await adapter.requestDevice();
  const ctx = canvas.getContext("webgpu"), format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device: dev, format, alphaMode: "opaque" });

  // The drops as the program scatters them, sent once.
  const first = new ArrayBuffer(n * 20), floats = new Float32Array(first), ints = new Int32Array(first);
  for (let i = 0; i < n; i++) {
    fresh((i * 7 + 1) % 65536, floats, ints, i * 5);
    floats[i * 5 + 1] = f(floats[i * 5 + 1] - spot(nextSeed(ints[i * 5 + 4])));
  }
  const drops = [0, 1].map(() => dev.createBuffer({ size: n * 20, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }));
  dev.queue.writeBuffer(drops[0], 0, first);
  const hand = dev.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const look = dev.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  const slide = dev.createComputePipeline({ layout: "auto", compute: { module: dev.createShaderModule({ code: SLIDE }), entryPoint: "slide" } });
  const slid = [0, 1].map((from) => dev.createBindGroup({ layout: slide.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: drops[from] } }, { binding: 1, resource: { buffer: drops[1 - from] } }, { binding: 2, resource: { buffer: hand } }] }));
  const shaded = dev.createShaderModule({ code: DRAW });
  const layout = dev.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }] });
  const pipes = dev.createPipelineLayout({ bindGroupLayouts: [layout] });
  const glass = dev.createRenderPipeline({ layout: pipes, vertex: { module: shaded, entryPoint: "glass" }, fragment: { module: shaded, entryPoint: "glassColour", targets: [{ format }] } });
  const blend = { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } };
  const beads = dev.createRenderPipeline({
    layout: pipes,
    vertex: { module: shaded, entryPoint: "drop", buffers: [{ arrayStride: 20, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }, { shaderLocation: 1, offset: 12, format: "float32" }] }] },
    fragment: { module: shaded, entryPoint: "dropColour", targets: [{ format, blend }] },
  });
  const looked = dev.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: look } }] });

  const state = { tick: 0, at: 0, spare: 0, z: 1, on: false, x: 0.5, y: 0.5, stopped: false };
  const handWords = new ArrayBuffer(16), handU = new Uint32Array(handWords), handF = new Float32Array(handWords);
  const lookWords = new Float32Array(16);
  let last;
  function frame(t) {
    if (state.stopped) return;
    state.spare += last === undefined ? 0 : Math.min((t - last) / 1000, 0.1);
    last = t;
    // At most two ticks a frame, as the page catches up.
    let ticks = 0;
    while (state.spare >= STEP && ticks < 2) { state.spare -= STEP; ticks++; }
    if (ticks === 2 && state.spare >= STEP) state.spare = 0;
    const enc = dev.createCommandEncoder();
    if (ticks) {
      handU[0] = state.on ? 1 : 0; handF[1] = state.x; handF[2] = state.y; handU[3] = n;
      dev.queue.writeBuffer(hand, 0, handWords);
      const c = enc.beginComputePass();
      c.setPipeline(slide);
      for (let i = 0; i < ticks; i++) { c.setBindGroup(0, slid[state.at]); c.dispatchWorkgroups(Math.ceil(n / 64)); state.at = 1 - state.at; state.tick++; }
      c.end();
    }
    const k = state.tick * 0.07;
    lookWords[0] = state.z;
    lookWords.set([0.7, 0.62, 0.35 * (0.9 + 0.1 * Math.sin(k)), 0, 0.18, 0.78, 0.2 * (0.9 + 0.1 * Math.sin(k * 1.3 + 2)), 0, 0.42, 0.3, 0.12 * (0.9 + 0.1 * Math.sin(k * 0.7 + 4)), 0], 4);
    dev.queue.writeBuffer(look, 0, lookWords);
    const p = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    p.setBindGroup(0, looked);
    p.setPipeline(glass); p.draw(6);
    p.setPipeline(beads); p.setVertexBuffer(0, drops[state.at]); p.draw(6, n);
    p.end();
    dev.queue.submit([enc.finish()]);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return {
    stop: () => { state.stopped = true; },
    wipe: (on, x, y) => { state.on = on; state.x = x; state.y = y; },
    closer: () => { state.z = state.z < 4 ? state.z * 2 : 1; },
  };
}
