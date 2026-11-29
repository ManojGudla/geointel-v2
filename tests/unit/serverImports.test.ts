import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/*
  Added 29 November 2026 after a production outage: every API route
  returned HTTP 500. The server code (api/) imports a few app modules from
  src/, and one of them gained an import through the "@/" path alias.
  Vite and these tests resolve "@/", so everything passed here; Vercel's
  functions run the files as written, where "@/" means nothing, so the
  module failed to load. And every route is loaded through one entry
  (api/[...path].ts), so one bad import took the whole API down.

  This walks everything the server loads at run time, from that entry,
  and fails on any run-time import the server cannot resolve: a path
  alias, or a bare "src/..." path. Type-only imports are erased before
  run time, so they are fine.
*/
const root = path.resolve(__dirname, "../..");

function resolveRelative(from: string, spec: string): string | null {
  const base = path.resolve(path.dirname(from), spec.replace(/\.js$/, ""));
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/** Run-time module specifiers in a file: imports and re-exports that are not type-only, and dynamic imports. */
export function runtimeSpecifiers(source: string): string[] {
  const out: string[] = [];
  const statement = /^\s*(import|export)\s+(type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["']/gm;
  for (const m of source.matchAll(statement)) {
    if (m[2]) continue; // import type / export type
    const names = m[3] ?? "";
    // `import { type A, type B } from` is type-only too.
    const braces = /^\{([\s\S]*)\}$/.exec(names.trim());
    if (braces && braces[1]!.split(",").every((n) => !n.trim() || /^type\s/.test(n.trim()))) continue;
    out.push(m[4]!);
  }
  for (const m of source.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) out.push(m[1]!);
  for (const m of source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]!);
  return out;
}

function walk(entry: string) {
  const seen = new Set<string>();
  const problems: string[] = [];
  const stack: Array<{ file: string; chain: string[] }> = [{ file: entry, chain: [] }];
  while (stack.length) {
    const { file, chain } = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const rel = path.relative(root, file);
    const source = fs.readFileSync(file, "utf8");
    for (const spec of runtimeSpecifiers(source)) {
      if (spec.startsWith("@/") || spec.startsWith("src/")) {
        problems.push(`${[...chain, rel].join(" -> ")} imports "${spec}" at run time`);
        continue;
      }
      if (!spec.startsWith(".")) continue; // packages and node: built-ins
      const next = resolveRelative(file, spec);
      if (next) stack.push({ file: next, chain: [...chain, rel] });
    }
  }
  return { seen, problems };
}

describe("the server's run-time imports", () => {
  it("never use a path the server cannot resolve, anywhere the API entry reaches", () => {
    const { seen, problems } = walk(path.join(root, "api/[...path].ts"));
    // The walk really does reach into the app code the server shares.
    expect([...seen].some((f) => f.includes(`${path.sep}src${path.sep}`))).toBe(true);
    expect(problems).toEqual([]);
  });

  it("tells a type-only import from a run-time one", () => {
    expect(runtimeSpecifiers('import type { A } from "@/types/gis";')).toEqual([]);
    expect(runtimeSpecifiers('import { type A, type B } from "@/x";')).toEqual([]);
    expect(runtimeSpecifiers('import { a, type B } from "@/x";')).toEqual(["@/x"]);
    expect(runtimeSpecifiers('export { parseHeight } from "@/lib/buildingHeight";')).toEqual(["@/lib/buildingHeight"]);
    expect(runtimeSpecifiers('const m = await import("@/y");')).toEqual(["@/y"]);
  });
});
