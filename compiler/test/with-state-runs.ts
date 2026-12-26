// What with-state-compiled.test.ts and with-state-compiled-2.test.ts share:
// the CLI, its environment, and a program's runs compiled.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { wasiImportsSource } from "../src/wasi-imports.ts";

export const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
export const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

// The compiled program's output on JavaScript and under Node's WASI, or
// its refusal.
export function compiledRuns(dir: string): { how: string; status: number | null; out: string; err: string }[] {
  return [["compile", "p.mjs"], ["wasi", "p.wasm"]].map(([how, out]) => {
    const file = join(dir, "..", out), r = spawnSync(process.execPath, [lab, how, dir, "-o", file], { encoding: "utf8", env });
    if (r.status !== 0) return { how, status: r.status, out: "", err: r.stderr };
    const run = how === "compile" ? spawnSync(process.execPath, [file], { encoding: "utf8" })
      : spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true }); process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[1])), wasiImports(w)));`, file], { encoding: "utf8" });
    return { how, status: 0, out: run.stdout, err: run.stderr };
  });
}
