// A page's frames drawn on the GPU from C (G29f2,
// docs/design/targets/GPU-DESKTOP.md): the page's C with c-gpu.ts's
// GPU_C, on wgpu-native over Mesa's lavapipe (Vulkan on the CPU), each
// frame drawn offscreen and saved. The glider's first frame against the
// one raster.ts draws on the CPU from the evaluator's frame, as a page
// without WebGPU draws it: the same picture, but for a few pixels where
// the two put an edge's pixel on either side.
// Needs lavapipe and wgpu-native (ters/test/wgpu-cpu.sh fetches them,
// and says where: TERS_WGPU).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { infer } from "../../ters/src/lang/infer.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { pageMain, showPage } from "../../ters/src/lang/page.ts";
import { useRender } from "../../ters/src/lang/html.ts";
import { rasterize } from "../../ters/src/lang/raster.ts";
import type { Value } from "../../ters/src/lang/run-values.ts";
import { fakeDoc } from "../../ters/test/fakedom.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitC } from "../src/c.ts";
import { GPU_C, GPU_SHOT_C } from "../src/c-gpu.ts";
import { cc } from "./c-harness.ts";

const wgpu = process.env.TERS_WGPU ?? "";
const icd = "/usr/share/vulkan/icd.d/lvp_icd.json";
const skip = !wgpu || !existsSync(join(wgpu, "webgpu.h")) ? "no wgpu-native (ters/test/wgpu-cpu.sh, then TERS_WGPU)" : !existsSync(icd) ? "no lavapipe (mesa-vulkan-drivers)" : false;

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null };
};

test("the glider's first frame drawn on the GPU from C is the one raster.ts draws (G29f2)", { skip }, () => {
  const p0 = loadProgram(join(import.meta.dirname, "../../ters/examples/glider-page"));
  const info = infer(p0.code, p0.pres.names, undefined, p0.options);
  const main = pageMain(p0.own.defs, info, p0.pres.names)!;
  const l = lowerScalar(p0.code, info, p0.pres.names, [main], { data: true, releases: true, handlers: true, threads: true, cells: true, draws: true });
  const dir = mkdtempSync(join(tmpdir(), "c-gpu-"));
  writeFileSync(join(dir, "page.c"), [emitC(l, { main, page: "ui-headless" }).c, GPU_C, GPU_SHOT_C].join("\n"));
  const lib = ["libwgpu_native.so", "libwgpu_native-release.so"].find((f) => existsSync(join(wgpu, f)))!;
  const b = spawnSync(cc, ["-std=gnu11", "-O1", "-ffp-contract=off", "-DTERS_GPU_SHOT", `-I${wgpu}`, "-o", join(dir, "page"), join(dir, "page.c"), `-L${wgpu}`, `-l:${lib}`, `-Wl,-rpath,${wgpu}`, "-lm", "-lpthread"]);
  assert.equal(b.status, 0, b.stderr.toString());
  const shot = join(dir, "first.ppm");
  const r = spawnSync(join(dir, "page"), ["width:960"], { env: { ...process.env, VK_ICD_FILENAMES: icd, TERS_GPU_SHOT: shot }, maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, r.stderr.toString());
  const ppm = readFileSync(shot), head = /^P6\n(\d+) (\d+)\n255\n/.exec(ppm.subarray(0, 32).toString("latin1"))!;
  const [w, h] = [Number(head[1]), Number(head[2])], px = ppm.subarray(head[0].length);

  let frame: { v: Value; call: (f: Value, ...a: Value[]) => Value } | null = null;
  useRender((_e, v, call) => { if (v !== null) frame ??= { v, call }; });
  showPage({ code: p0.code, info, names: p0.pres.names, main, program: "glider", doc: fakeDoc(), store: store(), console: { log() {}, error() {} }, frame: () => {} });
  assert.ok(frame, "the evaluator rendered no frame");
  const im = rasterize(frame!.v, w, h, frame!.call);
  // Each pixel's largest difference in red, green or blue.
  let far = 0, sum = 0;
  for (let i = 0; i < w * h; i++) {
    let d = 0;
    for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(px[i * 3 + k] - im.rgba[i * 4 + k]));
    sum += d;
    if (d > 24) far++;
  }
  // The sky, the hills and the glider: not one colour all over.
  assert.notDeepEqual([...px.subarray(0, 3)], [...px.subarray((w * h - 1) * 3, w * h * 3)]);
  assert.ok(sum / (w * h) < 0.5, `mean difference ${sum / (w * h)}`);
  assert.ok(far / (w * h) < 0.001, `${far} of ${w * h} pixels differ by more than 24`);
});
