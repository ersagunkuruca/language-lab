# The glider as a desktop app, drawn on the GPU (G29f)

Design note, 2026-12-12. Ersagun chose native GPU drawing for G29f (card,
12-12 10:52 UTC): the glider as a macOS and a Windows app, its frames
drawn with Metal and Direct3D, not a page in a web view.

## Where it stands

- Desktop apps exist (DESKTOP-APPS.md): the program as C, the page laid
  out in C (c-layout.ts), and a screen per platform. macos-app.ts draws
  boxes, texts and a canvas's 2D marks with AppKit and Core Graphics;
  windows-app.ts does the same with Direct2D.
- A page's 3D frames are `draw`s (FRAMES.md). The compiler turns each
  draw's vertex and fragment functions into a WGSL module and a site
  (gpu-draws.ts: the module, the leaves each capture, instance and
  corner gives). The page's JavaScript packs the instances into floats
  and draws the sites with WebGPU (ters/src/lang/gpu-frame.ts).
- C does not run `draw` at all. Today
  `ters build-native-app examples/glider-page --macos` stops with "main
  isn't in C: calls frame of, which uses draw, which C and WebAssembly
  don't run yet".

## The route: the same WGSL, through the WebGPU C API

There are two ways to reach Metal and Direct3D:

1. **Write MSL and HLSL ourselves** beside wgsl.ts, and write a Metal
   host and a Direct3D host by hand. That means two more shader printers
   and two GPU hosts, each to keep in step with the WGSL one.
2. **Call the WebGPU C API (`webgpu.h`) from the C**, through wgpu-native.
   It takes the WGSL we already print and draws it with Metal on macOS,
   Direct3D 12 on Windows, and Vulkan on Linux.

We take route 2. The draws are the page's own WGSL modules, so a frame
on the desktop is the page's frame, and one C host serves every
platform. It is still native drawing: no browser and no web view, just
the app's window and the platform's GPU API underneath. Route 1 stays
open if wgpu-native ever gets in the way: the shader IR is the same, so
MSL or HLSL printers could replace it per platform later.

- **Prior art and code we use:** wgpu and wgpu-native (gfx-rs, MIT or
  Apache-2.0) and the WebGPU C headers (webgpu-native/webgpu-headers,
  BSD-3-Clause). We link the library and do not copy its code. It is
  credited as a library the apps use, in CREDITS.md, in each app's
  README, and on the glider's page.
- **Where the library comes from.** On a Mac or a Windows machine,
  build.sh and build.bat fetch the wgpu-native release they name, check
  its SHA-256, and link it. The app carries the dylib or dll beside it.
  In this container, the Python wheel `wgpu` on PyPI ships the same
  library and headers (wgpu 0.33.0: libwgpu_native, webgpu.h and wgpu.h),
  so the tests can run here.
- **Tested here.** Linux has Mesa's lavapipe, a Vulkan driver on the
  CPU. A C file calling webgpu.h drew a full-screen WGSL triangle
  offscreen with it and read back the glider's gold (255, 204, 92) on
  12-12. So the C draws can be tested in CI with no GPU: draw a frame
  offscreen, read the pixels back, and compare them with the page's.

## Steps, one PR each

1. **G29f1 C runs `draw`.** In scalar.ts, on C a draw becomes a value
   holding its site's number, its captures packed as words, and its
   instances and mesh. The C page keeps the site table that gpu-draws.ts
   writes (the WGSL module and its leaves) and packs each instance's
   leaves into floats, as packsOf does for JS. A canvas's frame hands its
   draws to a new `ters_gpu` interface beside `ters_ui` (begin a frame,
   draw a site, end the frame). The headless ui in c-layout.ts records
   what it is given. Test: the glider's first frame on C gives the same
   draws, counts and packed words as the JS page.
   Built (12-12): `frame.draw:N` in scalar.ts (option `draws`, C only),
   `lab__draw_N` in c.ts packing a `lab_draw` cell, `ters_render` walking
   the frame, `ters_host.frame` and `ters_ui.gpu`. The test compares the
   meshes and instances with the evaluator's frame word for word; the
   captures (the camera) are checked only to move between frames.
2. **G29f2 A GPU host on webgpu.h.** One C file (`gpu.c`) does what
   gpu-frame.ts does: a pipeline per site, the uniform and instance
   buffers, the depth pass, and see-through blending. The cull pass, kept
   lists and textures come after it, as the glider needs them; until
   then every instance is drawn. Test on Linux with lavapipe: draw the
   glider's frames offscreen and compare them with the page's
   screenshots, within a small difference per pixel.
   Built (12-12): `compiler/src/c-gpu.ts` GPU_C (`ters_gpu_new`,
   `ters_gpu_frame`) and GPU_SHOT_C (offscreen, for tests). The page's
   CPU drawing (raster.ts) stands in for the screenshot: the glider's
   first frame from C matches it but for 0.0003% of its pixels (an edge
   pixel on the other side). CI fetches lavapipe and wgpu-native
   (ters/test/wgpu-cpu.sh) only in the shares that run c-gpu.test.ts.
3. **G29f3 macOS.** Screen.m gives the canvas a CAMetalLayer view.
   wgpu-native makes its surface from that layer, and CVDisplayLink
   drives the frames. Keys come from the desktop input that exists.
   build.sh fetches wgpu-native. The hand-run "macOS app" workflow builds
   the glider, flies it for a few seconds, and saves a screenshot.
   Built (12-12): macos-app.ts writes gpu.c (c-gpu.ts `gpuSource`) when
   the page renders frames, and Screen.m's `u_gpu` keeps a CAMetalLayer
   per canvas. The "macOS app" workflow (by hand, program glider-page)
   drew on the runner's Apple Paravirtual device, Metal, with no errors.
   A runner with no GPU would use the platform's fallback adapter, and
   one with none at all says so once and leaves the canvas blank.
4. **G29f4 Windows.** The same on the window's HWND (D3D12 underneath),
   in windows-app.ts, with build.bat fetching the dll. The "Windows app"
   workflow does the same check.
   Built (12-12): windows-app.ts writes gpu.c when the page renders
   frames; Screen.c's `u_gpu` gives each canvas a child window (class
   TersGpu, clicks pass through to the canvas) and a surface on its
   HWND. build.bat and build.sh fetch the win_amd64 wheel, check it by
   SHA-256 and ship the DLL by the name it gives itself, wgpu_native.dll.
   The "Windows app" workflow (by hand, run 48973228890, program
   glider-page) drew on Microsoft Basic Render Driver, Direct3D 12's
   software device, took a shot while flying and took its keys.
5. **G29f5 The bake (G16c).** The app reads the glider's baked hills
   from the C, as the page reads them in JS, so they are not computed at
   start.
   Built (12-12): build-native-app bakes as build-web does (main.ts
   `bakedHere`) for --macos and --windows, and ships each baked/<key>.bin:
   in the Mac app's Resources, beside the Windows .exe. C reads it
   (G16c1, BAKING.md). The glider's land is the bake that pays: headless,
   its C starts in 18 ms instead of 94 ms and draws the same first frame
   (compiler/test/c-baked.test.ts).

Each step is checked against the page's frames before the next one
starts. The row is done when the glider flies as a Mac app and as a
Windows app, and both look like the page.

## Left for later

- Signing and notarizing, as in DESKTOP-APPS.md (Ersagun's call).
- iOS and Android draws: wgpu-native runs there too (Metal and Vulkan),
  so the same gpu.c could serve the phone apps.
- Maps on the GPU on C (gpu-maps.ts kernels): the same API runs compute
  passes, so G12e and G12f's kernels could follow on the desktop.
