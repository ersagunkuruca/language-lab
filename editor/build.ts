// Bundles editor/main.ts (and the core it imports) into one self-contained
// HTML file. Needs esbuild: npm install, then npm run build-editor.
// It writes to the repository root, and the Pages workflow publishes the
// repository with these pages in it, so the editor is the site's home page.
// They are build output, not committed (.gitignore):
//   index.html     the editor; open it locally too
//   learn.html     docs/learn/LEARN.md, the front page that picks a level
//   tutorial.html  docs/learn/TUTORIAL.md as a page, its screenshots read
//                  from docs/learn/tutorial/
//   guide.html     docs/learn/GUIDE.md the same way (screenshots in
//                  docs/learn/guide/)
//   reactive.html  the Cells programs running live (editor/reactive.ts)
//   shaders.html   a program compiled to WGSL, drawn by WebGPU
//                  (editor/shaders.ts)
//   prebuilt/      the shipped examples compiled ahead (prebuild.ts, E245)
//   runtimes/      the page and sound runtimes with the solver, read when
//                  a page that solves asks for them (E280)
//   library.*.js   the library's JSON, read by the editor and Run's worker
//                  (E281)
//   example-files/ the example programs, a file a folder, read when one is
//                  opened (E282)
//   checks.json    the library's checks a fresh page reads (keptChecks.ts,
//                  I213)
//   apps/*.html    web apps written in the language (the programs
//                  editor/examples.json marks page: converter, dice, …),
//                  each one file built like `ters build-web` (WEB.md)

import { build } from "../ters/node_modules/esbuild/lib/main.js";
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { markdown } from "./markdown.ts";
import { mkdirSync } from "node:fs";
import { corePageRuntime, coreWorkletRuntime, folderFiles, recordings, webCorePage } from "../ters/cli/web.ts";
import { infer } from "../ters/src/lang/infer.ts";
import { loadProgram } from "../ters/src/lang/load.ts";
import { represented } from "../ters/cli/represented.ts";
import { representationsIn } from "../ters/src/lang/represent.ts";
import { placed } from "./heldPlaces.ts";
import { examplesPlugin, exampleFiles, heldOfFolder, type Manifest } from "./examplesPlugin.ts";
import { shadersBuilt } from "./shadersBuilt.ts";
import { prebuild } from "./prebuild.ts";

const here = new URL(".", import.meta.url).pathname;
const site = here + "../";
// The example programs (BACKLOG E205): the editor's picker and the pages.
const manifest = JSON.parse(readFileSync(here + "examples.json", "utf8")) as Manifest;
// What the editor's "Save page" puts before a page's compiled program.
// The runtimes and the examples are text elements of the page, read when
// they're needed, not parts of the script parsed before the first drawing
// (BACKLOG E204): main.ts reads them by id.
// What names the checks a browser keeps (checkStore.ts): the checker's and
// the library's sources, so a change to either checks again.
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.(ts|js|json|ters)$/.test(e.name) ? [`${dir}/${e.name}`] : []);
const checksKey = createHash("sha1");
for (const f of [...sources(site + "ters/src"), ...sources(site + "ters/library"), ...sources(site + "invertible/src")].sort()) checksKey.update(f.slice(site.length)).update(readFileSync(f));
const CHECKS_KEY = JSON.stringify(checksKey.digest("hex").slice(0, 16));
// The worker Run uses (editor/runWorker.ts), as text the editor starts. It
// reads the checks the page kept, under the same name.
// The library's JSON (ters/library/*.json, 7 MB) once, as a file of its
// own the editor and Run's worker both read (E281): it was in each of
// their scripts. In the bundles each import of one reads `self.labLibrary`,
// which library.<hash>.js sets before the editor's script runs; the worker
// is given it ahead of its own script (runViews.ts newWorker).
const shared = new Map<string, string>();
const sharedLibrary = { name: "shared-library", setup(b: { onLoad: (o: { filter: RegExp }, f: (a: { path: string }) => { contents: string; loader: "js" }) => void }) {
  b.onLoad({ filter: /[\\/]ters[\\/]library[\\/][^\\/]+\.json$/ }, (a) => {
    const name = a.path.split(/[\\/]/).pop()!.replace(/\.json$/, "");
    shared.set(name, a.path);
    return { contents: `export default self.labLibrary[${JSON.stringify(name)}];`, loader: "js" };
  });
} };
const worker = await build({ entryPoints: [here + "runWorker.ts"], bundle: true, format: "iife", target: "es2022", minify: true, write: false, plugins: [sharedLibrary], define: { CHECKS_KEY } });
const out = await build({ entryPoints: [here + "main.ts"], bundle: true, format: "iife", target: "es2022", minify: true, write: false, plugins: [examplesPlugin(manifest, "page"), sharedLibrary], define: { CORE_PAGE_RUNTIME: '""', RUN_WORKER: '""', CORE_WORKLET_RUNTIME: '""', CORE_PAGE_PLAIN_RUNTIME: '""', CORE_WORKLET_PLAIN_RUNTIME: '""', CHECKS_KEY } });
const js = out.outputFiles[0].text.replace(/<\/script/g, "<\\/script");
const text = (id: string, t: string) => `<script type="text/plain" id="${id}">${t.replace(/<\/script/gi, "<\\/script")}</script>\n`;
// The core IR's page and audio runtimes (E244): Save page prints from the
// core IR, and a page with sound plays in the preview.
// The two with the solver, 7.5 MB each, are files of their own, read when
// a page that solves asks for them (E280): in the page they were most of
// what a visit downloaded and parsed before the first drawing. Each is a
// script that hands its text over (runViews.ts loadRuntime), so it loads
// from a file:// page too, and is named by its content, so a browser keeps
// it across deploys that don't change it.
mkdirSync(site + "runtimes", { recursive: true });
for (const f of readdirSync(site + "runtimes")) if (f.endsWith(".js")) rmSync(site + "runtimes/" + f);
const runtimeFile = (id: string, t: string) => {
  const name = `runtimes/${id.replace(/^lab-core-/, "")}.${createHash("sha1").update(t).digest("hex").slice(0, 12)}.js`;
  writeFileSync(site + name, `labRuntime(${JSON.stringify(id)}, ${JSON.stringify(t)});\n`);
  return `<script type="text/plain" id="${id}" data-src="${name}"></script>\n`;
};
// The examples, a file a folder, read when opened (E282, exampleFiles.ts).
// Before the editor's script, the page reads those its first drawing asks
// for: the program it reopens (main.ts STORE's `current`, written first),
// one a link asks for (`?program=`), and the first example, which main.ts
// makes before either. document.write, so they run before the script.
// What a fresh page would check of the library first, made in a process
// of its own (keptChecks.ts, I213), and each example's definition groups
// (E314), a script each, read with the example's folders.
{
  const r = spawnSync(process.execPath, [here + "keptChecks.ts", JSON.parse(CHECKS_KEY), site + "checks.json"], { cwd: here + "../ters", stdio: "inherit" });
  if (r.status !== 0) throw new Error("keptChecks.ts failed");
  console.log(`checks.json: ${(statSync(site + "checks.json").size / 1024).toFixed(0)} KB`);
}
const exampleChecks: Record<string, string> = JSON.parse(readFileSync(site + "example-checks.json", "utf8"));
rmSync(site + "example-files", { recursive: true, force: true });
mkdirSync(site + "example-files");
const files = exampleFiles(manifest, (name, t) => writeFileSync(site + name, t));
const folders = Object.fromEntries(manifest.programs.filter((p) => p.editor !== false && p.folders?.length).map((p) => [p.program, p.folders]));
const first = manifest.programs.find((p) => p.editor !== false)!.program;
const exampleStart = `<script type="application/json" id="lab-example-files">${JSON.stringify(files)}</script>
<script type="application/json" id="lab-example-checks">${JSON.stringify(exampleChecks)}</script>
<script>(() => {
  const files = ${JSON.stringify(files)}, folders = ${JSON.stringify(folders)}, checks = ${JSON.stringify(exampleChecks)};
  const want = [${JSON.stringify(first)}, "numbers"];
  try { const m = /^\\{"current":("(?:[^"\\\\]|\\\\.)*")/.exec((localStorage.getItem("projectional-editor-v5") ?? "").slice(0, 400)); if (m) want.push(JSON.parse(m[1])); } catch {}
  try { const at = JSON.parse(localStorage.getItem("projectional-editor-v5-open") ?? "null"); if (at) want.push(at.program); } catch {}
  const asked = new URLSearchParams(location.search).get("program"); if (asked) want.push(asked);
  self.labExamples = {}; self.labExample = (f, t) => { self.labExamples[f] = t; };
  self.labExampleKept = {}; self.labExampleKeptBy = {}; self.labExampleChecks = (b, p, k) => { self.labExampleKeptBy[p] = k; Object.assign(self.labExampleKept, k); };
  for (const f of new Set(want.flatMap((p) => folders[p] ?? []))) if (files[f]) document.write('<script src="' + files[f] + '"><\\/script>');
  for (const p of new Set(want)) if (checks[p]) document.write('<script src="' + checks[p] + '"><\\/script>');
})();</script>
`;
const data = runtimeFile("lab-core-page-runtime", await corePageRuntime()) + runtimeFile("lab-core-worklet-runtime", await coreWorkletRuntime()) + text("lab-core-page-plain-runtime", await corePageRuntime(true)) + text("lab-core-worklet-plain-runtime", await coreWorkletRuntime(true)) + text("lab-run-worker", worker.outputFiles[0].text) + exampleStart;
// The text kept beside the parsed library, for the worker (newWorker).
const libraryText = JSON.stringify(Object.fromEntries([...shared].sort().map(([k, f]) => [k, JSON.parse(readFileSync(f, "utf8"))])));
const libraryName = `library.${createHash("sha1").update(libraryText).digest("hex").slice(0, 12)}.js`;
for (const f of readdirSync(site)) if (/^library\.[0-9a-f]+\.js$/.test(f)) rmSync(site + f);
writeFileSync(site + libraryName, `self.labLibraryText=${JSON.stringify(libraryText)};self.labLibrary=JSON.parse(self.labLibraryText);\n`);
const page = readFileSync(here + "page.html", "utf8").replace("<script>/*SCRIPT*/</script>", () => `${data}<script src="${libraryName}"></script>\n<script>${js}</script>`);
// page.html is the head's tags and styles, then the body from its first
// element on. The title and icon go in <head>: Chromium reads an icon link in
// the body too late and asks for /favicon.ico, which the site doesn't have (I306).
const bodyAt = page.indexOf("</style>\n") + "</style>\n".length;
const icon = /<link rel="icon"[^>]*>/.exec(page)?.[0] ?? "";
// The files the editor's script waits for, asked for from the head: their
// tags come after the 4 MB of the page, where the browser would find them
// only once the page had arrived (E282).
const preloads = [libraryName, ...(folders[first] ?? []).map((f) => files[f]).filter(Boolean)].map((src) => `<link rel="preload" href="${src}" as="script">\n`).join("");
writeFileSync(site + "index.html", `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n${page.slice(0, bodyAt)}${preloads}</head>\n<body>\n${page.slice(bodyAt)}</body>\n</html>\n`);
console.log(`index.html: ${(page.length / 1024).toFixed(0)} KB`);

// Each shipped page example and picture compiled once, here (E245,
// prebuild.ts): the editor takes it from prebuilt/ instead of compiling it.
console.log(`prebuilt/: ${(await prebuild(manifest, site)).length} pages, pictures and mains`);

// The tutorial, styled like the editor (same colours and fonts).
const tokens = page.slice(page.indexOf(":root {"), page.indexOf("* { box-sizing"));
// The other site pages share the editor's icon and fonts.
const links = icon + "\n" + (/<link rel="stylesheet" href="https:\/\/fonts[^>]*>/.exec(page)?.[0] ?? "");
// Links in a doc are relative to its folder (docs/learn/); the pages are at
// the root.
const docPage = (md: string, out: string, title: string) => {
  const dir = "docs/learn/";
  const body = markdown(readFileSync(site + dir + md, "utf8"), dir)
    .replace(/(src|href)="(?![a-z]+:|#|\/|index\.html|learn\.html|tutorial\.html|guide\.html)/g, `$1="${dir}`);
  writeFileSync(site + out, `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${links}
<style>
${tokens}
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 var(--font-ui); }
main { max-width: 46rem; margin: 0 auto; padding: 24px 16px 80px; }
nav { font-size: 14px; margin-bottom: 8px; }
a { color: var(--accent); }
h1, h2, h3 { line-height: 1.25; margin: 1.6em 0 0.5em; }
h1 { font-size: 30px; margin-top: 0.4em; }
h2 { font-size: 23px; } h3 { font-size: 18px; }
hr { border: 0; border-top: 1px solid var(--line); margin: 2.5em 0; }
code, pre { font-family: var(--font-code); font-size: 0.88em; }
:not(pre) > code { background: var(--panel); border: 1px solid var(--line); border-radius: 4px; padding: 0 3px; }
pre { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; overflow-x: auto; line-height: 1.45; }
table { border-collapse: collapse; width: 100%; font-size: 14px; display: block; overflow-x: auto; }
th, td { border-bottom: 1px solid var(--line); padding: 6px 8px; text-align: left; vertical-align: top; }
th { color: var(--muted); font-weight: 600; }
figure { margin: 1.2em 0; }
img { max-width: 100%; border: 1px solid var(--line); border-radius: 8px; }
figcaption { color: var(--muted); font-size: 13px; margin-top: 4px; }
figure.embed iframe { width: 100%; height: 640px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); }
</style>
</head>
<body>
<main>
<nav><a href="./">← Back to the editor</a></nav>
${body}
</main>
</body>
</html>
`);
};
// Where to start (LEARN.md): picks a level and links on to the two below.
docPage("LEARN.md", "learn.html", "Learn Ters");
docPage("TUTORIAL.md", "tutorial.html", "Ters tutorial");
// The hands-on start (GUIDE.md): the editor's Learn button opens it.
docPage("GUIDE.md", "guide.html", "A hands-on guide to Ters and its editor");

// The Cells page: reactive.html's text around editor/reactive.ts.
const rout = await build({ entryPoints: [here + "reactive.ts"], bundle: true, format: "iife", target: "es2022", minify: true, write: false });
const rjs = rout.outputFiles[0].text.replace(/<\/script/g, "<\\/script");
writeFileSync(site + "reactive.html", `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cells: reactivity and values on demand</title>
${links}
<style>
${tokens}
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 var(--font-ui); }
main { max-width: 72rem; margin: 0 auto; padding: 24px 16px 80px; }
nav { font-size: 14px; }
a { color: var(--accent); }
h1 { font-size: 30px; line-height: 1.25; margin: 0.6em 0 0.4em; }
h2 { font-size: 21px; margin: 0 0 12px; }
p { max-width: 46rem; }
code, pre { font-family: var(--font-code); font-size: 0.86em; }
:not(pre) > code { background: var(--panel); border: 1px solid var(--line); border-radius: 4px; padding: 0 3px; }
.hint, .credits, .log { color: var(--muted); font-size: 14px; }
.log { font-variant-numeric: tabular-nums; min-height: 1.6em; margin: 8px 0; }
.demo { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 18px; margin: 28px 0; }
.pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; }
@media (max-width: 860px) { .pair { grid-template-columns: minmax(0, 1fr); } }
pre.code { margin: 0; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; overflow: auto; max-height: 34rem; line-height: 1.45; font-size: 12.5px; }
.live { font-size: 15px; }
.ui-column { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
.ui-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
lab-part > .ui-column { gap: 6px; }
.ui-text { padding: 1px 6px; border-radius: 6px; font-family: var(--font-code); font-size: 14px; overflow-wrap: anywhere; }
.ui-button { font: inherit; font-size: 14px; padding: 4px 12px; border-radius: 8px; border: 1px solid var(--line); background: var(--bg); color: var(--fg); cursor: pointer; }
.ui-button:hover { border-color: var(--accent); }
.ui-entry { font: inherit; font-size: 14px; padding: 5px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--bg); color: var(--fg); min-width: 16rem; }
.ui-slider { display: flex; gap: 10px; align-items: center; font-size: 14px; }
.ui-slider-label { min-width: 3.5em; color: var(--muted); }
.ui-slider input { width: 14rem; accent-color: var(--accent); }
.ui-slider output { font-variant-numeric: tabular-nums; min-width: 2em; }
@keyframes ran { from { background: var(--hot-soft); box-shadow: 0 0 0 2px var(--hot); } to { background: transparent; box-shadow: 0 0 0 2px transparent; } }
.ran { animation: ran 0.9s ease-out; }
</style>
</head>
<body>
${readFileSync(here + "reactive.html", "utf8")}<script>${rjs}</script>
</body>
</html>
`);

// The shaders page: shaders.html's text around editor/shaders.ts.
// Its programs are compiled here, once, not in the page (shadersBuilt.ts).
const shadersStarted = performance.now();
const built = await shadersBuilt();
console.log(`shaders.html's programs compiled in ${Math.round((performance.now() - shadersStarted) / 1000)} s`);
const sout = await build({ entryPoints: [here + "shaders.ts"], bundle: true, format: "iife", target: "es2022", minify: true, write: false, define: { SHADERS_BUILT: JSON.stringify(built) } });
const sjs = sout.outputFiles[0].text.replace(/<\/script/g, "<\\/script");
writeFileSync(site + "shaders.html", `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Shaders: Ters on the GPU</title>
${links}
<style>
${tokens}
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 var(--font-ui); }
main { max-width: 72rem; margin: 0 auto; padding: 24px 16px 80px; }
nav { font-size: 14px; }
a { color: var(--accent); }
h1 { font-size: 30px; line-height: 1.25; margin: 0.6em 0 0.4em; }
h2 { font-size: 21px; margin: 0 0 12px; }
p { max-width: 46rem; }
code, pre { font-family: var(--font-code); font-size: 0.86em; }
:not(pre) > code { background: var(--panel); border: 1px solid var(--line); border-radius: 4px; padding: 0 3px; }
.hint, .credits, .log { color: var(--muted); font-size: 14px; }
.log { font-variant-numeric: tabular-nums; min-height: 1.6em; margin: 8px 0 0; }
.demo { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 18px; margin: 28px 0; }
.pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; }
@media (max-width: 860px) { .pair { grid-template-columns: minmax(0, 1fr); } }
pre.code { margin: 0; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; overflow: auto; max-height: 34rem; line-height: 1.45; font-size: 12.5px; }
.picture { display: block; width: 100%; aspect-ratio: 1; border-radius: 8px; background: #000; }
details { margin-top: 16px; }
summary { cursor: pointer; color: var(--muted); font-size: 14px; }
details .pair { margin-top: 10px; }
</style>
</head>
<body>
${readFileSync(here + "shaders.html", "utf8")}<script>${sjs}</script>
</body>
</html>
`);
console.log("shaders.html");

// The web apps: each example program whose main is a page, as one file.
mkdirSync(site + "apps", { recursive: true });
for (const name of manifest.programs.flatMap((p) => (p.page ? p.folders ?? [] : []))) {
  const p = loadProgram(here + "../ters/examples/" + name);
  const info = infer(p.code, p.pres.names, undefined, p.options);
  // Stored as `ters build-web` stores it (ters/cli/represented.ts): a list
  // read by position as an array, maps and sets as hash tables. As written,
  // the greenhouse walks its moths as a list and runs a frame a second.
  const r = represented({ title: name, code: p.code, own: p.own.defs, names: p.pres.names, info, reps: representationsIn(p.code, info, p.pres.names, p.own.defs), options: p.options }, p.named("main"), true);
  // What its decisions file holds, as `ters build-web` holds it.
  placed(Object.entries(heldOfFolder(name) ?? {}));
  writeFileSync(site + `apps/${name}.html`, await webCorePage(name[0].toUpperCase() + name.slice(1), r.code, r.info, r.names, p.named("main"), undefined, undefined, folderFiles(here + "../ters/examples/" + name, p.code)));
  placed();
  console.log(`apps/${name}.html`);
  // The recordings a page with sound plays (AUDIO.md), beside it.
  for (const f of recordings(p.code)) copyFileSync(here + `../ters/examples/${name}/${f}`, site + `apps/${f}`);
}
