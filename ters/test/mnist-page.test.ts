// examples/mnist-page: a network learning MNIST's digits on a page. Built
// as the site builds it (`ters build-web`) and run on a fake document, a
// step at a time: a pass over the 6000 training digits names most of the
// 1000 test digits right, and a 1 drawn on the pad is read as a 1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runInNewContext } from "node:vm";
import { FakeEl, fakeDoc } from "./fakedom.ts";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null };
};
const byText = (e: FakeEl, t: string): FakeEl | null =>
  e.tag === "button" && e.textContent === t ? e : e.kids.map((k) => (k instanceof FakeEl ? byText(k, t) : null)).find((x) => x) ?? null;
const byClass = (e: FakeEl, c: string): FakeEl | null =>
  e.attrs.get("class") === c ? e : e.kids.map((k) => (k instanceof FakeEl ? byClass(k, c) : null)).find((x) => x) ?? null;

test("the digits page learns: a pass names most test digits right, and reads a drawn 1", () => {
  const out = join(mkdtempSync(join(tmpdir(), "mnist-page-")), "page.html");
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../cli/ters.ts"), "build-web", join(import.meta.dirname, "../examples/mnist-page"), "-o", out], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const script = /<script>([\s\S]*)<\/script>/.exec(readFileSync(out, "utf8"))![1];
  const body = new FakeEl("body");
  const errors: unknown[] = [];
  // Each canvas paints into its own list; a pointer is in its own pixels.
  const texts = new Map<FakeEl, string[]>();
  const canvas = (tag: string) => {
    const e = new FakeEl(tag);
    if (tag !== "canvas") return e;
    const said: string[] = [];
    let font = "";
    texts.set(e, said);
    const ctx = new Proxy({}, { get: (_, k) => (k === "fillText" ? (t: string) => said.push(`${font} ${t}`) : k === "clearRect" ? () => (said.length = 0) : () => {}), set: (_, k, v) => ((k === "font" ? (font = String(v)) : 0), true) });
    return Object.assign(e, { getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  };
  runInNewContext(script, { document: { ...fakeDoc(), createElement: canvas, body }, localStorage: store(), console: { log() {}, error: (...a: unknown[]) => errors.push(a) }, requestAnimationFrame: () => 0 });
  const root = body.kids[0] as FakeEl;
  const step = byText(root, "Step")!;
  assert.ok(step, "a Step button");
  const status = () => byClass(root, "status")!.textContent;
  assert.equal(status(), "pass 1, batch 1 of 120");
  for (let i = 0; i < 120; i++) step.fire("click");
  const m = /^pass 2, batch 1 of 120 · loss ([\d.]+) · test: (\d+) of 1000 right$/.exec(status());
  assert.ok(m, status());
  assert.ok(Number(m[1]) < 1.5, `loss ${m[1]}`);
  assert.ok(Number(m[2]) >= 750, `${m[2]} right`);
  // A 1 drawn down the middle of the pad (the second canvas), in a few moves.
  const pad = [...texts.keys()][1];
  const at = (y: number) => ({ clientX: 100 - y / 40, clientY: y }) as never;
  pad.fire("pointerdown", at(30));
  for (let y = 40; y <= 170; y += 10) pad.fire("pointermove", at(y));
  pad.fire("pointerup", at(170));
  assert.ok(texts.get(pad)!.includes("44px system-ui, sans-serif 1"), texts.get(pad)!.join(", "));
  assert.deepEqual(errors, []);
});
