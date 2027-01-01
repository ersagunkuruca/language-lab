// Every web app opened in a browser (I4031): apps/*.html as editor/build.ts
// writes them, served from the site's root, each of its controls pressed
// once, in turn. Fails on any error a page throws or logs, and where a page
// is wider than a phone. Pond's Play, Step and Restart failed for weeks
// (I4029) while every test passed: the tests run its functions, not the page.
//
//   node editor/apps-smoke.ts [pond-page…]
//
// It uses the Chromium in CHROMIUM if set, otherwise the installed Chrome,
// with WebGPU on SwiftShader as compiler/gpu.ts runs it.

import { createServer } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
// playwright-core is ters/'s dev dependency; the editor has none of its own.
import playwright from "../ters/node_modules/playwright-core/index.js";
const { chromium } = playwright;

const site = join(import.meta.dirname, "..");
const only = process.argv.slice(2);
const apps = readdirSync(join(site, "apps")).filter((f) => f.endsWith(".html")).map((f) => f.slice(0, -5)).filter((n) => !only.length || only.includes(n));
if (!apps.length) { console.error("no app pages: npm run build-editor writes them"); process.exit(1); }

const server = createServer((q, r) => {
  const path = (q.url ?? "/").split("?")[0];
  if (path.includes("..")) { r.statusCode = 404; return r.end(); }
  if (path === "/favicon.ico") { r.statusCode = 204; return r.end(); }
  try { const body = readFileSync(join(site, path)); r.setHeader("content-type", path.endsWith(".html") ? "text/html" : "application/octet-stream"); r.end(body); } catch { r.statusCode = 404; r.end(); }
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const at = `http://127.0.0.1:${(server.address() as { port: number }).port}/apps/`;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? "/opt/google/chrome/chrome",
  args: ["--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader", "--use-angle=swiftshader",
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
const CONTROLS = "button, select, input, summary";
const PHONE = 390;

// Run in the page: presses the i-th control as it stands now, and says which
// it was; null past the last, "" for one that can't be pressed.
const press = ([sel, i]: [string, number]): string | null => {
  const e = document.querySelectorAll<HTMLInputElement>(sel)[i];
  if (!e) return null;
  // A file is the user's to choose.
  if (e.disabled || e.type === "file" || !e.checkVisibility()) return "";
  const said = `${e.tagName.toLowerCase()} "${(e.innerText || e.getAttribute("aria-label") || e.labels?.[0]?.innerText || e.type || "").replace(/\s+/g, " ").trim().slice(0, 40)}"`;
  const told = () => { for (const t of ["input", "change"]) e.dispatchEvent(new Event(t, { bubbles: true })); };
  if (e.tagName === "SELECT") { const s = e as unknown as HTMLSelectElement; s.selectedIndex = s.options.length - 1; told(); }
  else if (e.type === "range") { e.stepUp(); told(); }
  else if (e.type === "text" || e.type === "number" || e.type === "search") { e.value = /^[\d.]+$/.test(e.value) ? "3" : `${e.value}a`; told(); }
  else e.click();
  return said;
};

const failed: string[] = [];
for (const app of apps) {
  const began = Date.now(), errors: string[] = [];
  let where = "opening it", pressed = 0;
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const wrong = (text: string) => { const e = `${app}, ${where}: ${text.split("\n").slice(0, 3).join(" ").slice(0, 300)}`; if (!errors.includes(e)) errors.push(e); };
  page.on("pageerror", (e) => wrong(e.message));
  page.on("console", (m) => { if (m.type() === "error") wrong(m.text()); });
  page.on("dialog", (d) => void d.dismiss());
  try {
    await page.goto(`${at}${app}.html`, { timeout: 60_000 });
    await page.waitForTimeout(1000);
    for (let i = 0; i < 60; i++) {
      const said = await page.evaluate(press, [CONTROLS, i] as [string, number]);
      if (said === null) break;
      if (!said) continue;
      where = `after ${said}`;
      pressed++;
      await page.waitForTimeout(150);
    }
    // What a press began may fail later (a map on the workers, a fetch).
    await page.waitForTimeout(700);
    await page.close();
    where = "on a phone";
    const phone = await browser.newPage({ viewport: { width: PHONE, height: 844 } });
    await phone.goto(`${at}${app}.html`, { timeout: 60_000 });
    await phone.waitForTimeout(500);
    const wide = await phone.evaluate(() => document.documentElement.scrollWidth);
    if (wide > PHONE + 1) wrong(`it is ${wide} pixels wide on a screen of ${PHONE}`);
    await phone.close();
  } catch (e) { wrong((e as Error).message); }
  if (!page.isClosed()) await page.close();
  failed.push(...errors);
  console.log(`${errors.length ? "✖" : "✓"} ${app}: ${pressed} pressed, ${((Date.now() - began) / 1000).toFixed(1)} s`);
}
await browser.close();
server.close();
if (failed.length) { console.error(`\n${failed.join("\n")}`); process.exit(1); }
console.log(`${apps.length} app pages open and answer`);
