// A kernel reading a list beside its item (G32, gpu-lists.ts): a liquid's
// grain feels the grains within reach of it in the list its step's map
// captured. The list is the kernel's own buffer, kept on the GPU between
// ticks, and a grid its passes file finds the grains near, in the list's
// order. Run in headless Chromium (SwiftShader's WebGPU); skipped where
// there is none.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { represented } from "../../ters/cli/represented.ts";
import { Session } from "../../ters/mcp/session.ts";
import { lowerCore } from "../src/core-js.ts";
import { filingText } from "../src/gpu-lists.ts";
import { gpuMaps } from "../src/gpu-maps.ts";
import { keptOnGpu } from "../src/gpu-resident.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts"), liquid = join(import.meta.dirname, "programs/liquid-gpu");
const dir = mkdtempSync(join(tmpdir(), "gpu-lists-"));
const chromiumPath = (): string | undefined => {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const root = "/opt/pw-browsers";
  if (!existsSync(root)) return undefined;
  const d = readdirSync(root).find((x) => /^chromium-\d+$/.test(x));
  return d ? ["chrome-linux64", "chrome-linux"].map((x) => join(root, d, x, "chrome")).find((x) => existsSync(x)) : undefined;
};
const exe = chromiumPath();

// What a program's page keeps on the GPU, its kernels offered.
const kept = (at: string) => {
  const p = loadProgram(at), names = p.pres.names, main = p.own.defs.find((d) => names[d] === "main")!;
  const info = infer(p.code, names, undefined, p.options);
  const r = represented({ title: "liquid", code: p.code, own: p.own.defs, names, info, reps: representationsIn(p.code, info, names, p.own.defs), options: p.options }, main, true);
  const ir = lowerCore(r.code, r.info, r.names, [main]), kernels = gpuMaps(ir, "all");
  return { kernels, resident: keptOnGpu(ir, kernels).resident };
};

test("the liquid's step is a sure kernel reading the grains it captured by a grid, and they stay on the GPU (G32)", () => {
  const { kernels, resident } = kept(liquid);
  assert.deepEqual(resident.fields.map((f) => `${f.type}'s ${f.field}`), ["Tank's grains"]);
  assert.equal(resident.sites.length, 1);
  const k = kernels[resident.sites[0]];
  assert.equal(k.sure, true);
  assert.ok(k.words?.list?.grid);
  // No thread an item or a cell reads the grid with an atomic load: on a
  // graphics card those took most of a liquid's frame (G34).
  assert.doesNotMatch(k.wgsl, /atomicLoad\(&lab_grid/);
  // The captured list crosses as no words of the captures.
  assert.deepEqual(k.words.caps[k.words.list.cap], []);
  // Its square roots are only close to the CPU's, so it is a person's to hold.
  assert.ok(k.close);
});

// A step of two maps, the second taking the first's grains as its items and
// as the list it reads (G32b): the record made between them is gone in the
// lowered code, so the first's answers go to the second and never to the
// field, and they stay on the GPU all the same.
test("grains one map makes and the next reads in the same step stay on the GPU (G32b)", () => {
  const program = join(dir, "chained");
  cpSync(liquid, program, { recursive: true });
  const s = new Session(program);
  s.replace("ticked", "tank(((gs) => map(gs, (g) => ‹stepped grain›(g, gs, h, box)))(map(grains, (g) => ‹stepped grain›(g, grains, h, box))), h, box, spare)", "tank(map(grains, (g) => ‹stepped grain›(g, grains, h, box)), h, box, spare)");
  s.save();
  const { resident } = kept(program);
  assert.deepEqual(resident.fields.map((f) => `${f.type}'s ${f.field}`), ["Tank's grains"]);
  assert.equal(resident.sites.length, 2);
});

// A page of the liquid, its step held on the GPU (`close`) or left to the
// CPU, by the program's decisions.
function built(program: string, held: boolean): string {
  const out = `${program}.html`;
  assert.equal(spawnSync(process.execPath, [lab, "decisions", program], { encoding: "utf8" }).status, 0);
  const file = `${program}.decisions`, lines = readFileSync(file, "utf8").split("\n"), at = lines.findIndex((l) => / place: ticked's map: /.test(l));
  assert.match(lines[at], /: workers when slow; among main thread, workers, GPU close; /);
  if (held) { lines[at] = `held ${lines[at].replace(/: workers when slow;/, ": GPU close;")}`; writeFileSync(file, lines.join("\n")); }
  const r = spawnSync(process.execPath, [lab, "build-web", program, "-o", out], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(/fn lab_bounds\(/.test(readFileSync(out, "utf8")), held);
  return out;
}
// 2048 grains, the hand among them, a button stepping them once; shown,
// each of a grain's numbers summed. `ordered`: how crowded a grain is made
// to depend on the order its neighbours are met in, each counting half of
// what came before it.
function stepping(held: boolean, ordered: boolean): string {
  const program = join(dir, `steps-${held}-${ordered}`);
  cpSync(liquid, program, { recursive: true });
  const s = new Session(program);
  if (ordered) s.replace("feel", "‹so far›.crowd · 0.5 + 0.1 · as float64(o.x)", "‹so far›.crowd + w · w − 2 · w · closing");
  s.remove("main");
  s.define("main", "function", []);
  s.step("main", "now", "cell(touched(start tank(0), 200, 300))");
  const hole = /□(#\w+)/.exec(s.view("main"))![1];
  const all = (f: string) => `show(sum(map(read(now).grains, (g) => ${f})))`;
  s.replace(hole, `tag("main", [button("Step", (event) => write(now, ticked(read(now)))), p([text(() => ${all("as float64(g.x) + as float64(g.y)")} ++ " " ++ ${all("as float64(g.vx)")} ++ " " ++ ${all("as float64(g.vy)")} ++ " " ++ ${all("as float64(g.press)")} ++ " " ++ ${all("as float64(g.near)")})])])`);
  s.save();
  return built(program, held);
}
const browsed = async () => {
  const { chromium } = await import("../../ters/node_modules/playwright-core/index.mjs");
  return chromium.launch({ executablePath: exe, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader"] });
};

test("the liquid's steps on the GPU are the CPU's but for the last bits, its neighbours met in the list's order (G32)", { skip: !exe && "no Chromium" }, async () => {
  const browser = await browsed();
  try {
    const run = async (file: string, steps: number) => {
      const page = await browser.newPage();
      const wrong: string[] = [];
      page.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error") wrong.push(m.text()); });
      await page.addInitScript(() => {
        const w = window as unknown as { runs: number; GPUComputePassEncoder?: { prototype: { dispatchWorkgroups(...a: unknown[]): void } } }, c = w.GPUComputePassEncoder?.prototype;
        w.runs = 0;
        if (c) { const go = c.dispatchWorkgroups; c.dispatchWorkgroups = function (...x: unknown[]) { w.runs++; return go.apply(this, x); }; }
      });
      await page.goto(`file://${file}`);
      if (!(await page.evaluate(() => !!(navigator as { gpu?: unknown }).gpu))) return null;
      for (let i = 0; i < steps; i++) {
        const was = await page.textContent("p");
        await page.click("button");
        await page.waitForFunction((x: string) => document.querySelector("p")!.textContent !== x, was, { timeout: 20000 });
      }
      const said = (await page.textContent("p"))!.split(" ").map(Number), runs = await page.evaluate(() => (window as unknown as { runs: number }).runs);
      await page.close();
      assert.deepEqual(wrong, []);
      return { said, runs };
    };
    // After many steps the last bits have grown, as they do in a liquid.
    for (const [ordered, steps] of [[false, 6], [true, 1]] as const) {
      const gpu = await run(stepping(true, ordered), steps), cpu = await run(stepping(false, ordered), steps);
      if (!gpu || !cpu) return;
      // Five passes file the grid, and one steps the grains.
      assert.deepEqual([gpu.runs, cpu.runs], [6 * steps, 0]);
      gpu.said.forEach((x, k) => assert.ok(Math.abs(x - cpu.said[k]) <= 1e-4 * Math.max(1, Math.abs(cpu.said[k])), `${gpu.said} on the GPU, ${cpu.said} on the CPU`));
    }
  } finally { await browser.close(); }
});

test("the liquid's grains stay on the GPU through a frame's eight steps, nothing sent once the frames draw (G32)", { skip: !exe && "no Chromium" }, async () => {
  const program = join(dir, "flowing");
  cpSync(liquid, program, { recursive: true });
  const file = built(program, true), browser = await browsed();
  // And with no script of its own to start workers from, as the editor's
  // preview runs a page (G33a): a map held on the GPU goes there all the same.
  try { for (const preview of [false, true]) {
    const page = await browser.newPage();
    if (preview) await page.addInitScript(() => Object.defineProperty(Document.prototype, "currentScript", { get: () => null }));
    const wrong: string[] = [];
    page.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error") wrong.push(m.text()); });
    await page.addInitScript(() => {
      type W = { runs: number; reads: number; sent: number[]; drew?: number; GPUCommandEncoder?: { prototype: { beginRenderPass(...a: unknown[]): unknown } }; GPUComputePassEncoder?: { prototype: { dispatchWorkgroups(...a: unknown[]): void } }; GPUBuffer?: { prototype: { mapAsync(...a: unknown[]): Promise<void> } }; GPUQueue?: { prototype: { writeBuffer(b: unknown, o: number, d: ArrayBufferView, ...x: unknown[]): void } } };
      const w = window as unknown as W, c = w.GPUComputePassEncoder?.prototype, b = w.GPUBuffer?.prototype, q = w.GPUQueue?.prototype, r = w.GPUCommandEncoder?.prototype;
      w.runs = 0; w.reads = 0; w.sent = [];
      if (c) { const go = c.dispatchWorkgroups; c.dispatchWorkgroups = function (...x: unknown[]) { w.runs++; return go.apply(this, x); }; }
      if (r) { const begin = r.beginRenderPass; r.beginRenderPass = function (...x: unknown[]) { w.drew ??= w.runs; return begin.apply(this, x); }; }
      if (b) { const map = b.mapAsync; b.mapAsync = function (...x: unknown[]) { w.reads++; return map.apply(this, x); }; }
      if (q) { const write = q.writeBuffer; q.writeBuffer = function (buf: unknown, o: number, d: ArrayBufferView, ...x: unknown[]) { if (d.byteLength > 10000) w.sent.push(w.runs); return write.call(this, buf, o, d, ...x); }; }
      // Headless SwiftShader loses the device once a canvas presents.
      const ctx = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, t: string, ...x: unknown[]) => unknown;
      (HTMLCanvasElement.prototype as unknown as { getContext: typeof ctx }).getContext = function (t, ...x) {
        if (t !== "webgpu") return ctx.call(this, t, ...x);
        const canvas = this;
        const k = { tex: null as unknown, configure(cfg: { device: { createTexture(d: object): unknown }; format: string }) { k.tex = cfg.device.createTexture({ size: [canvas.width, canvas.height], format: cfg.format, usage: 0x10 | 0x01 }); }, getCurrentTexture: () => k.tex, unconfigure() {} };
        return k;
      };
    });
    await page.goto(`file://${file}`);
    if (!(await page.evaluate(() => !!(navigator as { gpu?: unknown }).gpu))) return;
    // Ten frames' steps, each step six passes and each frame's draw one.
    await page.waitForFunction(() => (window as unknown as { runs: number }).runs >= 490, undefined, { timeout: 60000 });
    const seen = await page.evaluate(() => { const w = window as unknown as { runs: number; reads: number; sent: number[]; drew: number }; return { runs: w.runs, reads: w.reads, sent: w.sent, drew: w.drew }; });
    assert.deepEqual(wrong, []);
    // Every grain sent only for the first steps: a step's answers stay once
    // the frames draw with WebGPU, which on a busy machine is a few steps
    // in, and one step may be under way as they start.
    assert.ok(seen.sent.every((r) => r < seen.drew + 12), `sent after ${seen.sent.join(" ")} runs, drawn from ${seen.drew}`);
    // A frame's steps go on together, so it waits for the GPU at most once.
    assert.ok(seen.reads <= seen.runs / 49 + 3, `${seen.runs} runs, ${seen.reads} waits`);
    await page.close();
  } } finally { await browser.close(); }
});

// A copy of the liquid's page to change, its decisions with it.
const pageCopy = (name: string) => {
  const program = join(dir, name), from = join(import.meta.dirname, "../../ters/examples/liquid-page");
  cpSync(from, program, { recursive: true });
  cpSync(`${from}.decisions`, `${program}.decisions`);
  // A small canvas: drawn with no graphics card, a full one takes seconds.
  const s = new Session(program);
  s.replace("main", '"128"', '"1920"');
  s.replace("main", '"72"', '"1080"');
  s.replace("frame of", 'texture("film", 128, 72)', 'texture("film", 960, 540)');
  for (const blur of ["a", "fine", "b", "broad"]) s.replace("frame of", `texture("${blur}", 64, 36)`, `texture("${blur}", 480, 270)`);
  return { program, s };
};

// A liquid's first map finds how crowded each grain is and leaves the
// grains where they are, so the second reads the grid the first filed (G35).
// Its steps also read the grains laid out by place (G36), in an order made
// anew every 32 grids. Without a grid kept (a WeakRef that never answers),
// and with neither (no WebGPU canvas, so each run's answers come back to
// the CPU), every grain is the same.
test("a map that moves no grain leaves its grid to the next, which moves them the same (G35)", { skip: !exe && "no Chromium" }, async () => {
  // The liquid of 32,768 grains first, not of 131,072: no graphics card here.
  const page = pageCopy("kept");
  page.s.replace("main", "cell(4)", "cell(8)");
  page.s.save();
  const { kernels, resident } = kept(page.program);
  const grids = resident.sites.map((s) => kernels[s].words!.list!.grid!);
  assert.deepEqual(grids.map((g) => !!g.keeps).sort(), [false, true]);
  assert.equal(grids[0].as, grids[1].as);
  const out = join(dir, "kept.html"), r = spawnSync(process.execPath, [lab, "build-web", page.program, "-o", out], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const browser = await browsed();
  try {
    const run = async (how: "kept" | "filed again" | "brought back") => {
      const tab = await browser.newPage(), wrong: string[] = [];
      tab.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error") wrong.push(m.text()); });
      await tab.addInitScript((how: string) => {
        const w = window as any, RUNS = 48;
        if (how === "filed again") w.WeakRef = class { deref() { return undefined; } };
        if (!w.GPUDevice) return;
        // A map's run is the encoder after its kernel's bindings, the ones
        // with a list (6) and its grid (7), which a draw's culling hasn't.
        // After the last run wanted, its answers (1) are copied out.
        const d = w.GPUDevice.prototype, e = w.GPUCommandEncoder.prototype, c = w.GPUComputePassEncoder.prototype;
        let runs = 0, passes = 0, map = false, outs: any = null, dev: any = null, copied: any = null;
        const bind = d.createBindGroup, finish = e.finish, go = c.dispatchWorkgroups, submit = w.GPUQueue.prototype.submit;
        d.createBindGroup = function (x: any) { const at = (i: number) => x.entries.find((y: any) => y.binding === i); if (at(1) && at(6) && at(7)) { map = true; outs = at(1).resource.buffer; dev = this; } return bind.call(this, x); };
        c.dispatchWorkgroups = function (...x: unknown[]) { if (map && runs >= RUNS / 2 && runs < RUNS) passes++; return go.apply(this, x); };
        e.finish = function (...x: unknown[]) {
          if (map && ++runs === RUNS) { copied = dev.createBuffer({ size: outs.size, usage: 9 }); this.copyBufferToBuffer(outs, 0, copied, 0, outs.size); }
          map = false;
          return finish.apply(this, x);
        };
        w.GPUQueue.prototype.submit = function (...x: unknown[]) {
          submit.apply(this, x);
          if (copied) { const b = copied; copied = null; void b.mapAsync(1).then(() => { w.end = { passes, words: Array.from(new Uint32Array(b.getMappedRange())) }; }); }
        };
        const ctx = HTMLCanvasElement.prototype.getContext as any;
        (HTMLCanvasElement.prototype as any).getContext = function (t: string, ...x: unknown[]) {
          if (t !== "webgpu") return ctx.call(this, t, ...x);
          if (how === "brought back") return null;
          const canvas = this, k: any = { configure(cfg: any) { k.tex = cfg.device.createTexture({ size: [canvas.width, canvas.height], format: cfg.format, usage: 0x11 }); }, getCurrentTexture: () => k.tex, unconfigure() {} };
          return k;
        };
      }, how);
      await tab.goto(`file://${out}`);
      if (!(await tab.evaluate(() => !!(navigator as { gpu?: unknown }).gpu))) return null;
      await tab.waitForFunction(() => !!(window as unknown as { end?: unknown }).end, undefined, { timeout: 90000 });
      const end = await tab.evaluate(() => (window as unknown as { end: { passes: number; words: number[] } }).end);
      await tab.close();
      assert.deepEqual(wrong, []);
      return end;
    };
    const once = await run("kept"), twice = await run("filed again"), plain = await run("brought back");
    if (!once || !twice || !plain) return;
    // Five passes file a grid, one copies the grains by place and one maps:
    // 24 runs, half of them filing. Eight more make the order again.
    assert.deepEqual([once.passes, (twice.passes - 24 * 7) % 8, plain.passes], [12 * 7 + 12 * 2, 0, 24 * 6]);
    assert.equal(once.words.length, 32768 * 8);
    for (const other of [twice, plain]) assert.ok(once.words.every((x, i) => x === other.words[i]), "the grains moved otherwise");
  } finally { await browser.close(); }
});

// Where there is no GPU after all (no WebGPU, or no adapter), a map held
// there compares every pair on the page's thread. A bath too big for that
// says so under its canvas and leaves the page answering, a smaller one
// picked then runs, and the line goes (I9006).
test("with no GPU, a liquid too big for the CPU says why and its page still answers; a small one runs (I9006)", { skip: !exe && "no Chromium" }, async () => {
  const { program, s } = pageCopy("no-gpu");
  // The liquid of 8,192 grains first, a button for one of 64.
  s.replace("main", "cell(2)", "cell(8)");
  s.replace("main", '‹size button›("few", 1, size, now)', '‹size button›("131,072 grains", 8, size, now)');
  s.replace("start tank", "range(if k = 1 then 64 else 2048 · k · k)", "range(2048 · k · k)");
  s.save();
  const out = join(dir, "no-gpu.html"), made = spawnSync(process.execPath, [lab, "build-web", program, "-o", out], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const browser = await browsed();
  try { for (const none of ["no WebGPU", "no adapter"]) {
    const page = await browser.newPage();
    await page.addInitScript((none: string) => Object.defineProperty(Navigator.prototype, "gpu", { get: () => (none === "no WebGPU" ? undefined : { requestAdapter: async () => null, getPreferredCanvasFormat: () => "bgra8unorm" }) }), none);
    await page.goto(`file://${out}`);
    const note = page.locator("[role=status]");
    await note.waitFor({ timeout: 20000 });
    assert.match((await note.textContent())!, /^This needs WebGPU, .* 8,192 items would take about \d+ m?s\.$/, none);
    await page.click("text=few");
    await note.waitFor({ state: "detached", timeout: 20000 });
    assert.equal(await page.textContent("button.held"), "few");
    await page.locator("text=/^\\d+ frames a second$/").waitFor({ timeout: 10000 });
    await page.close();
  } } finally { await browser.close(); }
});

// Two kernels file a grid the same way whatever their functions are named,
// and though one has a second name for a parameter (G38); not where a
// number differs.
test("two maps' filings are the same but for names (G38)", () => {
  const module = (place: string, item: string, second: boolean, far = "2.5") => `struct ${item} {\n  x: f32,\n}\n\nfn ${place}(p0: ${item}) -> f32 {\n${second ? "  let l2 = p0;\n  return l2.x;" : "  return p0.x;"}\n}\n\nfn reach_9(p0: ${item}) -> f32 {\n  return ${far};\n}\n`;
  const text = (place: string, item: string, second: boolean, far?: string) => filingText(module(place, item, second, far), [place, "reach_9"]);
  assert.equal(text("place_6", "grain_1", true), text("place_4", "grain_2", false));
  assert.notEqual(text("place_6", "grain_1", true), text("place_6", "grain_1", true, "3.5"));
});
