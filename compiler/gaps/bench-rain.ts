// GAPS.md game round 6, the round of stages 3 and 4 (compute and data kept
// on the GPU, lights): `node compiler/gaps/bench-rain.ts [drops…]` (20000
// by default; SECONDS=8). The Ters page (compiler/gaps/rain: rain-page as
// it was with its drops and three lamps, built with `ters build-web`, its
// slide held on the GPU in its decisions) beside the same rain written by
// hand for WebGPU (rain.ideal-gpu.js).
//
// Without a GPU (the default) both run in headless Chromium with WebGPU
// on SwiftShader, which runs on the CPU, so the round counts the work
// each asks for and leaves times to a real GPU. A frame's figures, after
// 3 s to warm up:
// - ticks: the slide's runs (two a frame at most);
// - dispatches, draws: compute dispatches and draw calls;
// - sent, back: bytes written to buffers, and bytes read back;
// - made: buffers made, and their bytes; left alive: how many of those
//   bytes were not destroyed by the frame's end (0 for a page whose
//   buffers are made once);
// - waits: times the page waits on the GPU for an answer (mapAsync);
// - main: main-thread milliseconds, from a CPU profile (idle left out);
// - gpu: milliseconds from a frame's submits to the GPU saying their work
//   is done, and the frames it finished a second (a page that never waits
//   can submit more than are done). On SwiftShader both are the CPU
//   filling triangles, and say little.
// And once: the WGSL each page gives the GPU, in lines.
//
// UNCULLED=1 adds a row: the slide held on the GPU and its draws held
// without their cull pass (G14b2), to show what culling every drop costs
// a frame where every drop is on the glass (GAPS.md RA5).
//
// FIRST=1 also prints each page's first seconds, for a stall when it
// starts: frames more than 50 ms apart, long tasks, pipelines asked for
// and made, big buffers sent, and the first waits on the GPU with how
// long each took.
//
// On a GPU: `GPU=1 node compiler/gaps/bench-rain.ts 20000 200000 2000000`
// (CHROMIUM=/path/to/chrome for another browser than the installed
// Chrome). Chrome opens with its own adapter and the pages draw to their
// canvases, so gpu and frames a second are the GPU's. A third row is
// added, the Ters page as written, where the page itself chooses whether
// the slide goes to the GPU.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../../ters/node_modules/esbuild/lib/main.js";
import { chromium } from "../../ters/node_modules/playwright-core/index.mjs";
import { Session } from "../../ters/mcp/session.ts";

const sizes = (process.argv.slice(2).length ? process.argv.slice(2) : ["20000"]).map(Number);
const seconds = Number(process.env.SECONDS ?? 8), onGpu = !!process.env.GPU;
const example = join(import.meta.dirname, "rain");
const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const dir = mkdtempSync(join(tmpdir(), "bench-rain-"));

// Counting what each page asks of the GPU. Headless SwiftShader loses the
// device once a canvas presents, so without a GPU the canvas is a texture
// of the page's device (as compiler/test/gpu-maps.test.ts does).
const COUNT = `((asTexture) => {
  const c = (globalThis.__rain = { frames: 0, dispatches: 0, draws: 0, sent: 0, back: 0, made: 0, madeBytes: 0, live: 0, waits: 0, submits: 0, gpuMs: 0, done: 0, wgsl: [], first: [] });
  const t0 = performance.now(), say = (s) => { if (performance.now() - t0 < 6000) c.first.push(\`\${(performance.now() - t0).toFixed(0).padStart(5)} ms  \${s}\`); };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) say(\`long task, \${e.duration.toFixed(0)} ms\`); }).observe({ type: "longtask", buffered: true }); } catch {}
  let last;
  const frame = (t) => { if (last !== undefined && t - last > 50) say(\`frame \${(t - last).toFixed(0)} ms after the last\`); last = t; requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
  if (!globalThis.GPUQueue) return;
  const asked = (kind) => { const was = GPUDevice.prototype[kind]; GPUDevice.prototype[kind] = function (...a) { const t = performance.now(), r = was.apply(this, a); say(\`\${kind}\`); if (r && r.then) r.then(() => say(\`\${kind} done, \${(performance.now() - t).toFixed(0)} ms\`), () => {}); else if (performance.now() - t > 5) say(\`\${kind} took \${(performance.now() - t).toFixed(0)} ms\`); return r; }; };
  for (const k of ["createComputePipeline", "createComputePipelineAsync", "createRenderPipeline", "createRenderPipelineAsync"]) asked(k);
  const mapped = GPUBuffer.prototype.mapAsync;
  let waited = 0;
  GPUBuffer.prototype.mapAsync = function (...a) { const t = performance.now(), r = mapped.apply(this, a); if (waited++ < 8) r.then(() => say(\`wait done, \${(performance.now() - t).toFixed(0)} ms\`), () => {}); return r; };
  const wrap = (proto, name, f) => { const was = proto[name]; proto[name] = function (...a) { f.apply(this, a); return was.apply(this, a); }; };
  wrap(GPUQueue.prototype, "writeBuffer", (b, off, data, dOff, size) => { if (data.byteLength > 100000) say(\`sent \${data.byteLength} bytes\`); c.sent += size !== undefined ? size * (data.BYTES_PER_ELEMENT ?? 1) : data.byteLength - (dOff ?? 0) * (data.BYTES_PER_ELEMENT ?? 1); });
  const sizes = new WeakMap(), make = GPUDevice.prototype.createBuffer, destroy = GPUBuffer.prototype.destroy;
  GPUDevice.prototype.createBuffer = function (d) { const b = make.call(this, d); c.made++; c.madeBytes += d.size; c.live += d.size; sizes.set(b, d.size); return b; };
  GPUBuffer.prototype.destroy = function () { if (sizes.has(this)) { c.live -= sizes.get(this); sizes.delete(this); } return destroy.call(this); };
  wrap(GPUDevice.prototype, "createShaderModule", (d) => c.wgsl.push(d.code));
  wrap(GPUCommandEncoder.prototype, "beginRenderPass", () => c.frames++);
  wrap(GPUComputePassEncoder.prototype, "dispatchWorkgroups", () => c.dispatches++);
  for (const n of ["draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect"]) wrap(GPURenderPassEncoder.prototype, n, () => c.draws++);
  wrap(GPUBuffer.prototype, "mapAsync", () => c.waits++);
  const read = GPUBuffer.prototype.getMappedRange;
  GPUBuffer.prototype.getMappedRange = function (...a) { const r = read.apply(this, a); c.back += r.byteLength; return r; };
  const submit = GPUQueue.prototype.submit;
  GPUQueue.prototype.submit = function (...a) { const r = submit.apply(this, a), t = performance.now(); c.submits++; this.onSubmittedWorkDone().then(() => { c.gpuMs += performance.now() - t; c.done++; }, () => {}); return r; };
  if (!asTexture) return;
  const ctx = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (t, ...x) {
    if (t !== "webgpu") return ctx.call(this, t, ...x);
    const canvas = this, k = { tex: null, configure(cfg) { k.tex = cfg.device.createTexture({ size: [canvas.width, canvas.height], format: cfg.format, usage: 0x10 | 0x01 }); }, getCurrentTexture: () => k.tex, unconfigure() {} };
    return k;
  };
})(${!onGpu});`;

// The Ters page with n drops; `held`: its slide held on the GPU, which
// SwiftShader's timing would never choose; `unculled`: its draws held
// without a cull pass too.
function tersPage(n: number, held: boolean, unculled = false): string {
  const d = join(mkdtempSync(join(dir, "ters-")), "rain"), out = `${d}.html`;
  cpSync(example, d, { recursive: true });
  new Session(d).replace("drops on page", String(n), "20000");
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, [lab, ...args], { encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr); };
  if (held) {
    run("decisions", d);
    const file = `${d}.decisions`, lines = readFileSync(file, "utf8").split("\n"), at = lines.findIndex((l) => / place: ticked's map: /.test(l));
    if (at < 0) throw new Error("no decisions entry for the slide's map");
    lines[at] = `held ${lines[at].replace(/: workers when slow, the GPU where the browser has WebGPU;/, ": GPU;")}`;
    if (unculled) lines.forEach((l, i) => { if (/'s draw culling: GPU;/.test(l)) lines[i] = `held ${l.replace("culling: GPU;", "culling: none;")}`; });
    writeFileSync(file, lines.join("\n"));
  }
  run("build-web", d, "-o", out);
  return out;
}

// The page by hand with n drops.
async function idealPage(n: number): Promise<string> {
  const out = await build({
    stdin: { contents: `import { startRain } from "./rain.ideal-gpu.js"; const c = document.createElement("canvas"); c.width = 640; c.height = 480; document.body.append(c); startRain(c, ${n});`, resolveDir: import.meta.dirname, loader: "js" },
    bundle: true, format: "iife", write: false, logLevel: "warning", minify: true,
  });
  const f = join(dir, `ideal-${n}.html`);
  writeFileSync(f, `<!doctype html><meta charset="utf-8"><body><script>${out.outputFiles[0].text}</script>`);
  return f;
}

type Counts = Record<"frames" | "dispatches" | "draws" | "sent" | "back" | "made" | "madeBytes" | "live" | "waits" | "submits" | "gpuMs" | "done", number>;
interface Measured { per: Counts; main: number; fps: number; ticks: number; wgsl: number; modules: number; adapter: string; first: string[] }
// `ticksBy`: what counts a tick: the page by hand dispatches once a tick,
// the Ters page waits once a tick for its steps' sum.
async function measure(page: string, ticksBy: "dispatches" | "waits"): Promise<Measured> {
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : onGpu ? { channel: "chrome" } : { executablePath: "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome" }),
    headless: !onGpu,
    args: ["--no-sandbox", "--enable-unsafe-webgpu", ...(onGpu ? [] : ["--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader"])],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 800, height: 800 } });
    const errors: string[] = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await p.addInitScript(COUNT);
    // The profiler starts before the page: started later, it walks the
    // page's heap at once (with 2 million drops a frame of 400 ms or more
    // that was the bench's, not the page's), so only its samples in the
    // measured seconds are counted.
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
    await p.goto(`file://${page}`);
    await p.waitForTimeout(3000);
    const counts = () => p.evaluate(() => { const { wgsl, first, ...c } = (globalThis as unknown as { __rain: Counts & { wgsl: string[]; first: string[] } }).__rain; return c; });
    const before = await counts(), from = ((await cdp.send("Runtime.evaluate", { expression: "0" }), Date.now()));
    await p.waitForTimeout(seconds * 1000);
    const { profile } = await cdp.send("Profiler.stop") as { profile: { nodes: { id: number; callFrame: { functionName: string } }[]; samples: number[]; timeDeltas: number[]; startTime: number; endTime: number } };
    const after = await counts();
    if (errors.length) throw new Error(errors.join("\n"));
    const frames = after.frames - before.frames;
    if (!frames) throw new Error("no frame was drawn with WebGPU");
    const name = new Map(profile.nodes.map((n) => [n.id, n.callFrame.functionName]));
    let busy = 0;
    // Sample times are the profiler's clock in µs; the window is its last
    // `seconds`, measured back from its end.
    const start = profile.endTime - (Date.now() - from) * 1000;
    let at = profile.startTime;
    profile.samples.forEach((s, i) => { at += profile.timeDeltas[i]; if (at >= start && name.get(s) !== "(idle)") busy += profile.timeDeltas[i] / 1000; });
    const per = Object.fromEntries(Object.keys(after).map((k) => [k, (after[k as keyof Counts] - before[k as keyof Counts]) / frames])) as Counts;
    const { wgsl, first } = await p.evaluate(() => (globalThis as unknown as { __rain: { wgsl: string[]; first: string[] } }).__rain);
    const adapter = await p.evaluate(async () => { const a = await (navigator as unknown as { gpu: { requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string; description?: string } } | null> } }).gpu.requestAdapter(); return [a?.info?.vendor, a?.info?.architecture, a?.info?.description].filter(Boolean).join(" "); });
    const done = after.done - before.done;
    // Frames whose work the GPU finished: a page that never waits can
    // submit frames faster than they are done.
    const finished = done / ((after.submits - before.submits) / frames);
    per.gpuMs = done ? (after.gpuMs - before.gpuMs) / done * (after.submits - before.submits) / frames : NaN;
    return { per, main: busy / frames, fps: finished / seconds, ticks: per[ticksBy], wgsl: wgsl.join("\n").split("\n").filter((l) => l.trim()).length, modules: wgsl.length, adapter, first };
  } finally { await browser.close(); }
}

const whole = (x: number) => Math.round(x).toLocaleString("en");
const row = (way: string, m: Measured) => `| ${way} | ${m.ticks.toFixed(2)} | ${m.per.dispatches.toFixed(2)} | ${m.per.draws.toFixed(0)} | ${whole(m.per.sent)} | ${whole(m.per.back)} | ${m.per.made.toFixed(1)}, ${whole(m.per.madeBytes)} | ${whole(m.per.live)} | ${m.per.waits.toFixed(2)} | ${m.main.toFixed(2)} | ${m.wgsl} in ${m.modules} | ${m.per.gpuMs.toFixed(1)} | ${m.fps.toFixed(1)} |`;
let said = false;
const firsts: string[] = [];
const shown = (way: string, m: Measured) => { firsts.push(`\n${way}, its first seconds:\n${m.first.join("\n") || "(nothing)"}`); return row(way, m); };
for (const n of sizes) {
  const ideal = await measure(await idealPage(n), "dispatches");
  if (!said) {
    said = true;
    console.log(`adapter: ${ideal.adapter || "unnamed"}\n`);
    console.log(`| drops, way | ticks | dispatches | draws | bytes sent | bytes back | buffers made, bytes | left alive, bytes | waits | main ms | WGSL lines | gpu ms | frames done a second |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|`);
  }
  console.log(shown(`${whole(n)}, by hand`, ideal));
  console.log(shown(`${whole(n)}, Ters, slide held on the GPU`, await measure(tersPage(n, true), "waits")));
  if (onGpu) console.log(shown(`${whole(n)}, Ters as written`, await measure(tersPage(n, false), "waits")));
  if (process.env.UNCULLED) console.log(shown(`${whole(n)}, Ters, slide held on the GPU, drawn unculled`, await measure(tersPage(n, true, true), "waits")));
}
if (process.env.FIRST) console.log(firsts.join("\n"));
