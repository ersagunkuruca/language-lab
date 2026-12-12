// A page's frames drawn on the GPU from C (G29f2,
// docs/design/targets/GPU-DESKTOP.md): the screens' side of ters_ui's
// gpu, on the WebGPU C API (webgpu.h). wgpu-native (gfx-rs, MIT or
// Apache-2.0; github.com/gfx-rs/wgpu-native) runs it on Metal, Direct3D
// 12 or Vulkan; its headers are webgpu-native/webgpu-headers
// (BSD-3-Clause). The desktop screens (macos-app.ts, windows-app.ts) put
// GPU_C beside the page's C and give it their window's surface;
// GPU_SHOT_C draws offscreen and saves each frame, for the tests, which
// run it on Mesa's lavapipe (Vulkan on the CPU).

// ters_gpu_new(device, format), then ters_gpu_frame(g, view, w, h,
// passes, n) for each frame: the passes as ters_host's frame gives them
// (c.ts), drawn into the texture view, w by h pixels.
export const GPU_C = String.raw`// A page's frames on the GPU through the WebGPU C API (G29f2,
// docs/design/targets/GPU-DESKTOP.md): what gpu-frame.ts does in a
// browser, for a screen in C. Each site's WGSL module (ters_draw_sites)
// becomes a render pipeline; each draw binds its captures (a uniform),
// its instances and its mesh's corners (storage buffers) and draws the
// mesh's triangles once per instance. wgpu-native (gfx-rs, MIT or
// Apache-2.0) runs it on Metal, Direct3D 12 or Vulkan.
// Not yet: copy passes, textures a fragment samples, captured Arrays and
// the cull pass (every instance is drawn).
#include <string.h>
#include <stdlib.h>
#include <stdio.h>
#include "webgpu.h"
#include "wgpu.h"

#define TG_SV(s) ((WGPUStringView){ (s), WGPU_STRLEN })
typedef struct { WGPUBuffer caps, items, corners, tris; size_t capsn, itemsn; uint32_t mesh; WGPUBindGroup group; WGPURenderPipeline groupFor; } tg_slot;
typedef struct { int site, depth; WGPURenderPipeline p; } tg_pipe;
typedef struct ters_gpu {
  WGPUDevice device; WGPUQueue queue; WGPUTextureFormat format;
  tg_pipe *pipes; size_t npipes;
  tg_slot *slots; size_t nslots;
  WGPUTexture depth; int dw, dh;
} ters_gpu;

ters_gpu *ters_gpu_new(WGPUDevice device, WGPUTextureFormat format) {
  ters_gpu *g = calloc(1, sizeof *g);
  if (!g) return 0;
  g->device = device; g->queue = wgpuDeviceGetQueue(device); g->format = format;
  return g;
}

// A CSS colour as the clear's four numbers from 0 to 1: #rgb, #rrggbb,
// #rrggbbaa, rgb() and rgba(); black otherwise.
static void tg_colour(const char *s, size_t n, double *c) {
  char b[64]; if (n > 63) n = 63; memcpy(b, s, n); b[n] = 0;
  c[0] = c[1] = c[2] = 0; c[3] = 1;
  unsigned v;
  if (b[0] == '#') {
    size_t k = strlen(b + 1);
    v = (unsigned)strtoul(b + 1, 0, 16);
    if (k == 3) { c[0] = ((v >> 8) & 15) / 15.0; c[1] = ((v >> 4) & 15) / 15.0; c[2] = (v & 15) / 15.0; }
    else if (k == 6) { c[0] = ((v >> 16) & 255) / 255.0; c[1] = ((v >> 8) & 255) / 255.0; c[2] = (v & 255) / 255.0; }
    else if (k == 8) { c[0] = ((v >> 24) & 255) / 255.0; c[1] = ((v >> 16) & 255) / 255.0; c[2] = ((v >> 8) & 255) / 255.0; c[3] = (v & 255) / 255.0; }
    return;
  }
  double r, g, bl, a = 1;
  if (sscanf(b, "rgba(%lf,%lf,%lf,%lf)", &r, &g, &bl, &a) >= 3 || sscanf(b, "rgb(%lf,%lf,%lf)", &r, &g, &bl) == 3) { c[0] = r / 255; c[1] = g / 255; c[2] = bl / 255; c[3] = a; }
}

static WGPURenderPipeline tg_pipeline(ters_gpu *g, int site, const ters_draw_site *s, int depth) {
  for (size_t i = 0; i < g->npipes; i++) if (g->pipes[i].site == site && g->pipes[i].depth == depth) return g->pipes[i].p;
  WGPUShaderSourceWGSL src = { .chain = { .sType = WGPUSType_ShaderSourceWGSL }, .code = TG_SV(s->wgsl) };
  WGPUShaderModule m = wgpuDeviceCreateShaderModule(g->device, &(WGPUShaderModuleDescriptor){ .nextInChain = &src.chain });
  WGPUBlendState blend = { .color = { WGPUBlendOperation_Add, WGPUBlendFactor_SrcAlpha, WGPUBlendFactor_OneMinusSrcAlpha }, .alpha = { WGPUBlendOperation_Add, WGPUBlendFactor_One, WGPUBlendFactor_OneMinusSrcAlpha } };
  WGPUColorTargetState target = { .format = g->format, .blend = &blend, .writeMask = WGPUColorWriteMask_All };
  WGPUDepthStencilState ds = { .format = WGPUTextureFormat_Depth24Plus, .depthWriteEnabled = s->colour != 4 ? WGPUOptionalBool_True : WGPUOptionalBool_False, .depthCompare = WGPUCompareFunction_Less,
    .stencilFront = { WGPUCompareFunction_Always, WGPUStencilOperation_Keep, WGPUStencilOperation_Keep, WGPUStencilOperation_Keep }, .stencilBack = { WGPUCompareFunction_Always, WGPUStencilOperation_Keep, WGPUStencilOperation_Keep, WGPUStencilOperation_Keep }, .stencilReadMask = ~0u, .stencilWriteMask = ~0u };
  WGPURenderPipeline p = wgpuDeviceCreateRenderPipeline(g->device, &(WGPURenderPipelineDescriptor){
    .vertex = { .module = m, .entryPoint = TG_SV("lab_vs") },
    .fragment = &(WGPUFragmentState){ .module = m, .entryPoint = TG_SV("lab_fs"), .targetCount = 1, .targets = &target },
    .primitive = { .topology = WGPUPrimitiveTopology_TriangleList },
    .depthStencil = depth ? &ds : 0,
    .multisample = { .count = 1, .mask = ~0u } });
  wgpuShaderModuleRelease(m);
  g->pipes = realloc(g->pipes, sizeof *g->pipes * (g->npipes + 1));
  g->pipes[g->npipes++] = (tg_pipe){ site, depth, p };
  return p;
}

// A buffer of at least n bytes (16 at least, a multiple of 16), made
// again when it is too small, with the words written to it.
static WGPUBuffer tg_put(ters_gpu *g, WGPUBuffer b, size_t *had, const uint32_t *w, size_t words, WGPUBufferUsage usage) {
  size_t n = words * 4, size = n < 16 ? 16 : (n + 15) / 16 * 16;
  if (!b || *had < size) {
    if (b) wgpuBufferRelease(b);
    b = wgpuDeviceCreateBuffer(g->device, &(WGPUBufferDescriptor){ .usage = usage | WGPUBufferUsage_CopyDst, .size = size });
    *had = size;
  }
  if (n) wgpuQueueWriteBuffer(g->queue, b, 0, w, n);
  return b;
}

// The frame's passes drawn into view, w by h pixels. Its draws' buffers
// are kept by where they are in the frame (pass, draw), and a mesh is
// sent again only when its number changed.
void ters_gpu_frame(ters_gpu *g, WGPUTextureView view, int w, int h, const ters_pass *p, size_t n) {
  size_t slots = 0;
  for (size_t i = 0; i < n; i++) slots += p[i].n;
  if (slots > g->nslots) { g->slots = realloc(g->slots, sizeof *g->slots * slots); memset(g->slots + g->nslots, 0, sizeof *g->slots * (slots - g->nslots)); g->nslots = slots; }
  WGPUCommandEncoder enc = wgpuDeviceCreateCommandEncoder(g->device, 0);
  size_t at = 0;
  for (size_t i = 0; i < n; i++) {
    // Only passes into the canvas for now.
    if (p[i].copy || p[i].target) { at += p[i].n; continue; }
    if (p[i].depth && (!g->depth || g->dw != w || g->dh != h)) {
      if (g->depth) wgpuTextureRelease(g->depth);
      g->depth = wgpuDeviceCreateTexture(g->device, &(WGPUTextureDescriptor){ .usage = WGPUTextureUsage_RenderAttachment, .dimension = WGPUTextureDimension_2D, .size = { (uint32_t)w, (uint32_t)h, 1 }, .format = WGPUTextureFormat_Depth24Plus, .mipLevelCount = 1, .sampleCount = 1 });
      g->dw = w; g->dh = h;
    }
    WGPURenderPipeline *pipes = calloc(p[i].n + 1, sizeof *pipes);
    for (size_t j = 0; j < p[i].n; j++) {
      const ters_drawn *d = &p[i].draws[j];
      tg_slot *s = &g->slots[at + j];
      size_t had;
      had = s->capsn; s->caps = tg_put(g, s->caps, &had, d->caps, (size_t)d->s->caps, WGPUBufferUsage_Uniform); s->capsn = had;
      WGPUBuffer was = s->items;
      had = s->itemsn; s->items = tg_put(g, s->items, &had, d->instances, (size_t)d->n * (size_t)d->s->instance, WGPUBufferUsage_Storage); s->itemsn = had;
      int fresh = was != s->items;
      if (s->mesh != d->mesh || !s->corners) {
        size_t a = 0, b = 0;
        if (s->corners) wgpuBufferRelease(s->corners);
        if (s->tris) wgpuBufferRelease(s->tris);
        s->corners = 0; s->tris = 0;
        s->corners = tg_put(g, 0, &a, d->corners, (size_t)d->ncorners * (size_t)d->s->corner, WGPUBufferUsage_Storage);
        s->tris = tg_put(g, 0, &b, d->triangles, d->ntriangles, WGPUBufferUsage_Index);
        s->mesh = d->mesh; fresh = 1;
      }
      WGPURenderPipeline pl = tg_pipeline(g, d->site, d->s, p[i].depth);
      pipes[j] = pl;
      if (fresh || !s->group || s->groupFor != pl) {
        if (s->group) wgpuBindGroupRelease(s->group);
        WGPUBindGroupEntry e[3] = { { .binding = 0, .buffer = s->caps, .size = WGPU_WHOLE_SIZE }, { .binding = 1, .buffer = s->items, .size = WGPU_WHOLE_SIZE }, { .binding = 2, .buffer = s->corners, .size = WGPU_WHOLE_SIZE } };
        WGPUBindGroupLayout l = wgpuRenderPipelineGetBindGroupLayout(pl, 0);
        s->group = wgpuDeviceCreateBindGroup(g->device, &(WGPUBindGroupDescriptor){ .layout = l, .entryCount = 3, .entries = e });
        wgpuBindGroupLayoutRelease(l);
        s->groupFor = pl;
      }
    }
    double c[4]; tg_colour(p[i].clear, p[i].cn, c);
    WGPURenderPassColorAttachment ca = { .view = view, .loadOp = WGPULoadOp_Clear, .storeOp = WGPUStoreOp_Store, .clearValue = { c[0], c[1], c[2], c[3] }, .depthSlice = WGPU_DEPTH_SLICE_UNDEFINED };
    WGPUTextureView dv = p[i].depth ? wgpuTextureCreateView(g->depth, 0) : 0;
    WGPURenderPassDepthStencilAttachment da = { .view = dv, .depthLoadOp = WGPULoadOp_Clear, .depthStoreOp = WGPUStoreOp_Store, .depthClearValue = 1 };
    WGPURenderPassEncoder rp = wgpuCommandEncoderBeginRenderPass(enc, &(WGPURenderPassDescriptor){ .colorAttachmentCount = 1, .colorAttachments = &ca, .depthStencilAttachment = dv ? &da : 0 });
    for (size_t j = 0; j < p[i].n; j++) {
      const ters_drawn *d = &p[i].draws[j];
      tg_slot *s = &g->slots[at + j];
      if (!d->n || !d->ntriangles) continue;
      wgpuRenderPassEncoderSetPipeline(rp, pipes[j]);
      wgpuRenderPassEncoderSetBindGroup(rp, 0, s->group, 0, 0);
      wgpuRenderPassEncoderSetIndexBuffer(rp, s->tris, WGPUIndexFormat_Uint32, 0, WGPU_WHOLE_SIZE);
      wgpuRenderPassEncoderDrawIndexed(rp, d->ntriangles, d->n, 0, 0, 0);
    }
    wgpuRenderPassEncoderEnd(rp);
    wgpuRenderPassEncoderRelease(rp);
    if (dv) wgpuTextureViewRelease(dv);
    free(pipes);
    at += p[i].n;
  }
  WGPUCommandBuffer cb = wgpuCommandEncoderFinish(enc, 0);
  wgpuQueueSubmit(g->queue, 1, &cb);
  wgpuCommandBufferRelease(cb);
  wgpuCommandEncoderRelease(enc);
}

// A window's surface (G29f3, G29f4): the device made at the first frame,
// on an adapter that can draw to it, and each frame drawn into the
// surface's texture at the canvas's size and shown. A screen makes the
// surface from its own (a CAMetalLayer, an HWND) with ters_gpu_surface.
static WGPUInstance tg_instance; static WGPUAdapter tg_adapter; static WGPUDevice tg_device; static ters_gpu *tg_main; static int tg_failed;
static void tg_got_adapter(WGPURequestAdapterStatus s, WGPUAdapter a, WGPUStringView m, void *u1, void *u2) { (void)u1; (void)u2; if (s != WGPURequestAdapterStatus_Success) fprintf(stderr, "no GPU adapter: %.*s\n", (int)m.length, m.data); tg_adapter = a; }
static void tg_got_device(WGPURequestDeviceStatus s, WGPUDevice d, WGPUStringView m, void *u1, void *u2) { (void)u1; (void)u2; if (s != WGPURequestDeviceStatus_Success) fprintf(stderr, "no GPU device: %.*s\n", (int)m.length, m.data); tg_device = d; }
static void tg_said(WGPUDevice const *d, WGPUErrorType t, WGPUStringView m, void *u1, void *u2) { (void)d; (void)u1; (void)u2; fprintf(stderr, "GPU error %d: %.*s\n", (int)t, (int)m.length, m.data); }
WGPUSurface ters_gpu_surface(const WGPUChainedStruct *source) {
  if (!tg_instance) tg_instance = wgpuCreateInstance(0);
  return wgpuInstanceCreateSurface(tg_instance, &(WGPUSurfaceDescriptor){ .nextInChain = (WGPUChainedStruct *)source });
}
// 0 when nothing could be drawn (no adapter: said once on stderr). *cw and
// *ch: the size the surface was last given, kept by the screen.
int ters_gpu_present(WGPUSurface surface, int *cw, int *ch, int w, int h, const ters_pass *p, size_t n) {
  if (tg_failed || !surface || w < 1 || h < 1) return 0;
  if (!tg_main) {
    wgpuInstanceRequestAdapter(tg_instance, &(WGPURequestAdapterOptions){ .compatibleSurface = surface, .powerPreference = WGPUPowerPreference_HighPerformance }, (WGPURequestAdapterCallbackInfo){ .mode = WGPUCallbackMode_AllowSpontaneous, .callback = tg_got_adapter });
    // None on the GPU (a machine with no GPU, such as a CI runner's): the
    // platform's own drawing on the CPU, where it has one (WARP).
    if (!tg_adapter) wgpuInstanceRequestAdapter(tg_instance, &(WGPURequestAdapterOptions){ .compatibleSurface = surface, .forceFallbackAdapter = 1 }, (WGPURequestAdapterCallbackInfo){ .mode = WGPUCallbackMode_AllowSpontaneous, .callback = tg_got_adapter });
    if (tg_adapter) wgpuAdapterRequestDevice(tg_adapter, &(WGPUDeviceDescriptor){ .uncapturedErrorCallbackInfo = { .callback = tg_said } }, (WGPURequestDeviceCallbackInfo){ .mode = WGPUCallbackMode_AllowSpontaneous, .callback = tg_got_device });
    if (!tg_device) { tg_failed = 1; return 0; }
    WGPUAdapterInfo info = { 0 };
    wgpuAdapterGetInfo(tg_adapter, &info);
    printf("gpu %.*s (backend %d)\n", (int)info.device.length, info.device.data, (int)info.backendType);
    WGPUSurfaceCapabilities caps = { 0 };
    wgpuSurfaceGetCapabilities(surface, tg_adapter, &caps);
    // A browser's canvas: BGRA, its numbers as they are (not sRGB).
    WGPUTextureFormat f = caps.formatCount ? caps.formats[0] : WGPUTextureFormat_BGRA8Unorm;
    for (size_t i = 0; i < caps.formatCount; i++) if (caps.formats[i] == WGPUTextureFormat_BGRA8Unorm || caps.formats[i] == WGPUTextureFormat_RGBA8Unorm) { f = caps.formats[i]; break; }
    tg_main = ters_gpu_new(tg_device, f);
  }
  if (*cw != w || *ch != h) {
    wgpuSurfaceConfigure(surface, &(WGPUSurfaceConfiguration){ .device = tg_device, .format = tg_main->format, .usage = WGPUTextureUsage_RenderAttachment, .width = (uint32_t)w, .height = (uint32_t)h, .alphaMode = WGPUCompositeAlphaMode_Auto, .presentMode = WGPUPresentMode_Fifo });
    *cw = w; *ch = h;
  }
  WGPUSurfaceTexture st = { 0 };
  wgpuSurfaceGetCurrentTexture(surface, &st);
  if (st.status != WGPUSurfaceGetCurrentTextureStatus_SuccessOptimal && st.status != WGPUSurfaceGetCurrentTextureStatus_SuccessSuboptimal) { if (st.texture) wgpuTextureRelease(st.texture); *cw = 0; return 0; }
  WGPUTextureView view = wgpuTextureCreateView(st.texture, 0);
  ters_gpu_frame(tg_main, view, w, h, p, n);
  wgpuSurfacePresent(surface);
  wgpuTextureViewRelease(view);
  wgpuTextureRelease(st.texture);
  return 1;
}
`;

// Offscreen (tests): with TERS_GPU_SHOT set, a device on the first
// adapter, and each frame drawn into a texture of the canvas's size and
// written to that path as a PPM. tg_shot is called from the headless
// screen's gpu (c-layout.ts UI_HEADLESS_C, built with -DTERS_GPU_SHOT).
export const GPU_SHOT_C = String.raw`// Offscreen: a device on the first adapter, each frame drawn into a
// texture and read back to TERS_GPU_SHOT as a PPM.
static ters_gpu *tg_g; static WGPUDevice tg_dev; static WGPUAdapter tg_ad; static int tg_mapped;
static void tg_on_a(WGPURequestAdapterStatus s, WGPUAdapter a, WGPUStringView m, void *u1, void *u2) { (void)s; (void)m; (void)u1; (void)u2; tg_ad = a; }
static void tg_on_d(WGPURequestDeviceStatus s, WGPUDevice d, WGPUStringView m, void *u1, void *u2) { (void)s; (void)u1; (void)u2; if (!d) fprintf(stderr, "device: %.*s\n", (int)m.length, m.data); tg_dev = d; }
static void tg_on_m(WGPUMapAsyncStatus s, WGPUStringView m, void *u1, void *u2) { (void)m; (void)u1; (void)u2; tg_mapped = s == WGPUMapAsyncStatus_Success ? 1 : -1; }
static void tg_error(WGPUDevice const *d, WGPUErrorType t, WGPUStringView m, void *u1, void *u2) { (void)d; (void)u1; (void)u2; fprintf(stderr, "gpu error %d: %.*s\n", (int)t, (int)m.length, m.data); }
static void tg_shot(double cw, double chh, const ters_pass *p, size_t n) {
  const char *path = getenv("TERS_GPU_SHOT");
  if (!path) return;
  int W = (int)cw, H = (int)chh;
  if (!tg_g) {
    WGPUInstance I = wgpuCreateInstance(0);
    wgpuInstanceRequestAdapter(I, 0, (WGPURequestAdapterCallbackInfo){ .mode = WGPUCallbackMode_AllowSpontaneous, .callback = tg_on_a });
    if (!tg_ad) { fputs("no GPU adapter\n", stderr); exit(4); }
    wgpuAdapterRequestDevice(tg_ad, &(WGPUDeviceDescriptor){ .uncapturedErrorCallbackInfo = { .callback = tg_error } }, (WGPURequestDeviceCallbackInfo){ .mode = WGPUCallbackMode_AllowSpontaneous, .callback = tg_on_d });
    if (!tg_dev) exit(4);
    tg_g = ters_gpu_new(tg_dev, WGPUTextureFormat_RGBA8Unorm);
  }
  WGPUTexture tex = wgpuDeviceCreateTexture(tg_dev, &(WGPUTextureDescriptor){ .usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc, .dimension = WGPUTextureDimension_2D, .size = { (uint32_t)W, (uint32_t)H, 1 }, .format = WGPUTextureFormat_RGBA8Unorm, .mipLevelCount = 1, .sampleCount = 1 });
  WGPUTextureView view = wgpuTextureCreateView(tex, 0);
  ters_gpu_frame(tg_g, view, W, H, p, n);
  uint32_t row = ((uint32_t)W * 4 + 255) / 256 * 256;
  WGPUBuffer out = wgpuDeviceCreateBuffer(tg_dev, &(WGPUBufferDescriptor){ .usage = WGPUBufferUsage_CopyDst | WGPUBufferUsage_MapRead, .size = (uint64_t)row * H });
  WGPUCommandEncoder enc = wgpuDeviceCreateCommandEncoder(tg_dev, 0);
  wgpuCommandEncoderCopyTextureToBuffer(enc, &(WGPUTexelCopyTextureInfo){ .texture = tex }, &(WGPUTexelCopyBufferInfo){ .layout = { .bytesPerRow = row, .rowsPerImage = (uint32_t)H }, .buffer = out }, &(WGPUExtent3D){ (uint32_t)W, (uint32_t)H, 1 });
  WGPUCommandBuffer cb = wgpuCommandEncoderFinish(enc, 0);
  wgpuQueueSubmit(wgpuDeviceGetQueue(tg_dev), 1, &cb);
  tg_mapped = 0;
  wgpuBufferMapAsync(out, WGPUMapMode_Read, 0, (size_t)row * H, (WGPUBufferMapCallbackInfo){ .mode = WGPUCallbackMode_AllowSpontaneous, .callback = tg_on_m });
  while (!tg_mapped) wgpuDevicePoll(tg_dev, 1, 0);
  const unsigned char *px = wgpuBufferGetConstMappedRange(out, 0, (size_t)row * H);
  FILE *f = fopen(path, "wb");
  fprintf(f, "P6\n%d %d\n255\n", W, H);
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) fwrite(px + (size_t)y * row + (size_t)x * 4, 1, 3, f);
  fclose(f);
  wgpuBufferUnmap(out); wgpuBufferRelease(out); wgpuTextureViewRelease(view); wgpuTextureRelease(tex);
}
`;

// GPU_C as a file of its own beside a page's C (the desktop screens): the
// types its frames come in, cut from the page's C so the two can't differ.
export function gpuSource(pageC: string): string {
  const types = [/typedef struct \{ const char \*wgsl;[^}]*\} ters_draw_site;/, /typedef struct ters_drawn \{[^}]*\} ters_drawn;/, /typedef struct ters_pass \{[^}]*\} ters_pass;/].map((r) => {
    const m = r.exec(pageC);
    if (!m) throw new Error("the page's C has no frames to draw");
    return m[0];
  });
  return ["#include <stdint.h>", "#include <stddef.h>", ...types, GPU_C].join("\n");
}
// Whether a page's C draws frames on the GPU (a canvas's render, G29f1).
export const drawsFrames = (pageC: string): boolean => pageC.includes("static const ters_draw_site ters_draw_sites[]");

// wgpu-native for the desktop screens' build scripts: the wgpu wheel on
// PyPI (wgpu-py 0.33.0, wgpu-native 29.0.1.1), which carries the library
// and its headers, fetched and checked against these SHA-256s.
export const WGPU_WHEELS = {
  arm64: { url: "https://files.pythonhosted.org/packages/94/36/b5652fa7e44e33ac476b2a74a2236bbe69fd6d712056dc717db4ff28120a/wgpu-0.33.0-py3-none-macosx_11_0_arm64.whl", sha256: "ab0e1da941ca6b7a06f3ff28863045d4ca2122d0b176eb81b0ed4503f2b7a4c1", lib: "libwgpu_native-release.dylib" },
  x86_64: { url: "https://files.pythonhosted.org/packages/97/49/87ca16b45e79491803e19490566be4a56dd8667c389ee675ffe5a8de1273/wgpu-0.33.0-py3-none-macosx_10_9_x86_64.whl", sha256: "486896116cc2256b95614808b18052c81ab997f98dff5558446068a37f2404ea", lib: "libwgpu_native-release.dylib" },
  win64: { url: "https://files.pythonhosted.org/packages/c8/b0/92c91610b14158f53b2b4cb213ace4fd017fd87822c96c2ec46936709617/wgpu-0.33.0-py3-none-win_amd64.whl", sha256: "8f17bd24115d74657234eacd5410d7cc1e6b6366ef9ff515e99d7463e17e8895", lib: "wgpu_native-release.dll" },
} as const;
